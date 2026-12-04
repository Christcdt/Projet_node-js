import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { HttpError } from "../http/errors.ts";
import type { Context, HttpResponse } from "../http/types.ts";
import { safeJoin } from "./store.ts";

const TYPES: Readonly<Record<string, string>> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
};

export function typeFromExt(file: string): string {
  const dot = file.lastIndexOf(".");
  const ext = dot === -1 ? "" : file.slice(dot).toLowerCase();
  return TYPES[ext] ?? "application/octet-stream";
}

/** Serve a file after the calling entity route has authorized access to it. */
export const serveFile = async (
  ctx: Context<Readonly<{ path: string }>>,
): Promise<HttpResponse> => {
  // The route resolver folds empty path segments, so check the original URL
  // too; otherwise /files//etc/passwd could become the relative path
  // "etc/passwd" before it reaches safeJoin.
  if (
    ctx.path.includes("//") ||
    ctx.params.path.split("/").some((segment) => segment === "")
  ) {
    throw new HttpError(404, "NOT_FOUND", "Fichier introuvable");
  }

  const file = safeJoin(ctx.config.uploads.dir, ctx.params.path);
  const base = await realpath(ctx.config.uploads.dir).catch(() =>
    resolve(ctx.config.uploads.dir),
  );
  const real = await realpath(file).catch(() => undefined);
  if (!real || (real !== base && !real.startsWith(base + sep))) {
    throw new HttpError(404, "NOT_FOUND", "Fichier introuvable");
  }
  const info = await stat(real);
  if (!info.isFile()) {
    throw new HttpError(404, "NOT_FOUND", "Fichier introuvable");
  }
  return {
    status: 200,
    headers: {
      "content-length": String(info.size),
      "cache-control": "private, max-age=3600",
    },
    body: {
      kind: "stream",
      stream: createReadStream(real),
      contentType: typeFromExt(real),
    },
  };
};
