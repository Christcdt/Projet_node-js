import { HttpError } from "../http/errors.ts";
import type { HttpResponse, StoredFile } from "../http/types.ts";
import { extractBoundary, parseMultipart } from "../files/multipart.ts";
import { removeStoredUpload, storeUpload } from "../files/store.ts";
import { readBody } from "./body.ts";
import type { Middleware } from "./compose.ts";

export type UploadOptions = Readonly<{
  field: string;
  required?: boolean;
}>;

export const upload = (options: UploadOptions): Middleware => {
  return async (ctx, next) => {
    const contentType = ctx.headers["content-type"] ?? "";
    const boundary = extractBoundary(contentType);

    if (boundary === undefined) {
      if (options.required === true) {
        throw new HttpError(
          422,
          "VALIDATION_FAILED",
          `Fichier « ${options.field} » requis`,
          [
            {
              path: options.field,
              code: "required",
              message: "fichier requis",
            },
          ],
        );
      }
      return next();
    }

    const raw = await readBody(ctx.raw.body, ctx.config.uploads.maxBytes);
    const parsed = parseMultipart(raw, boundary);

    const files: Record<string, StoredFile> = {};
    const stored: StoredFile[] = [];
    const cleanup = async (): Promise<void> => {
      const results = await Promise.allSettled(
        stored.map((file) => removeStoredUpload(file, ctx.config.uploads)),
      );
      const failures = results.flatMap((result) =>
        result.status === "rejected" ? [result.reason] : []
      );
      if (failures.length > 0) {
        throw new AggregateError(failures, "Impossible de supprimer les fichiers téléversés");
      }
    };

    let response: HttpResponse;
    try {
      for (const part of parsed.parts) {
        if (part.name === options.field && files[part.name] === undefined) {
          const file = await storeUpload(part.content, ctx.config.uploads);
          files[part.name] = file;
          stored.push(file);
        }
      }

      if (options.required === true && files[options.field] === undefined) {
        throw new HttpError(
          422,
          "VALIDATION_FAILED",
          `Fichier « ${options.field} » requis`,
          [
            {
              path: options.field,
              code: "required",
              message: "fichier requis",
            },
          ],
        );
      }

      response = await next({ body: parsed.fields, files });
    } catch (error: unknown) {
      try {
        await cleanup();
      } catch (cleanupError: unknown) {
        throw new AggregateError(
          [error, cleanupError],
          "Le traitement de la requête et le nettoyage du téléversement ont échoué",
        );
      }
      throw error;
    }

    if (response.status >= 400) await cleanup();
    return response;
  };
};
