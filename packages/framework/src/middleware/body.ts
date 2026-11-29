import { Buffer } from "node:buffer";
import { HttpError } from "../http/errors.ts";
import type { Middleware } from "./compose.ts";

export async function readBody(
  stream: AsyncIterable<Buffer>,
  limit: number,
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;

  for await (const chunk of stream) {
    size += chunk.length;
    if (size > limit) {
      throw new HttpError(
        413,
        "PAYLOAD_TOO_LARGE",
        `Corps limité à ${limit} octets`,
      );
    }
    chunks.push(chunk);
  }

  return Buffer.concat(chunks);
}

export const body = (): Middleware => async (ctx, next) => {
  const contentType = (ctx.headers["content-type"] ?? "").trim().toLowerCase();
  if (!contentType.startsWith("application/json")) return next();

  const raw = await readBody(ctx.raw.body, ctx.config.body.maxBytes);
  if (raw.length === 0) return next({ body: undefined });

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.toString("utf8")) as unknown;
  } catch {
    throw new HttpError(400, "INVALID_JSON", "Le corps n'est pas un JSON valide");
  }

  return next({ body: parsed });
};
