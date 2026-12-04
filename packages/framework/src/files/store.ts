import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { HttpError } from "../http/errors.ts";
import type { FrameworkConfig, StoredFile } from "../http/types.ts";

export function safeJoin(root: string, relative: string): string {
  const base = resolve(root);
  const target = resolve(base, relative);
  if (target !== base && !target.startsWith(base + sep)) {
    throw new HttpError(404, "NOT_FOUND", "Fichier introuvable");
  }
  return target;
}

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const SIGNATURES = [
  {
    type: "image/jpeg",
    ext: ".jpg",
    test: (b: Buffer) =>
      b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  },
  {
    type: "image/png",
    ext: ".png",
    test: (b: Buffer) => b.length >= 8 && b.subarray(0, 8).equals(PNG_MAGIC),
  },
  {
    type: "image/webp",
    ext: ".webp",
    test: (b: Buffer) =>
      b.length >= 12 &&
      b.toString("ascii", 0, 4) === "RIFF" &&
      b.toString("ascii", 8, 12) === "WEBP",
  },
] as const;

export function detectFileType(
  content: Buffer,
): (typeof SIGNATURES)[number] | undefined {
  return SIGNATURES.find((s) => s.test(content));
}

export async function storeUpload(
  content: Buffer,
  cfg: FrameworkConfig["uploads"],
): Promise<StoredFile> {
  const kind = detectFileType(content);
  if (!kind || !cfg.allowedTypes.includes(kind.type)) {
    throw new HttpError(415, "UNSUPPORTED_MEDIA_TYPE", "Type de fichier refusé");
  }
  const name = `${randomUUID()}${kind.ext}`;
  await mkdir(cfg.dir, { recursive: true });
  await writeFile(safeJoin(cfg.dir, name), content, { flag: "wx" });
  return { name, type: kind.type, size: content.length };
}

export async function removeStoredUpload(
  file: StoredFile,
  cfg: FrameworkConfig["uploads"],
): Promise<void> {
  try {
    await unlink(safeJoin(cfg.dir, file.name));
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
}
