import { HttpError } from "../http/errors.ts";
import type { StoredFile } from "../http/types.ts";
import { extractBoundary, parseMultipart } from "../files/multipart.ts";
import { storeUpload } from "../files/store.ts";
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
    for (const part of parsed.parts) {
      if (part.name === options.field && files[part.name] === undefined) {
        files[part.name] = await storeUpload(part.content, ctx.config.uploads);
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

    return next({ body: parsed.fields, files });
  };
};
