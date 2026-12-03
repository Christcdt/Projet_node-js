import { Buffer } from "node:buffer";
import { promisify } from "node:util";
import {
  brotliCompress,
  deflate as deflateAsync,
  gzip as gzipAsync,
} from "node:zlib";
import { Readable } from "node:stream";
import type { HttpResponse } from "../http/types.ts";
import type { Middleware } from "./compose.ts";

const ORDER = ["br", "gzip", "deflate"] as const;
type Encoding = (typeof ORDER)[number];

const zip: Record<Encoding, (input: Buffer) => Promise<Buffer>> = {
  br: promisify(brotliCompress),
  gzip: promisify(gzipAsync),
  deflate: promisify(deflateAsync),
};

export function negotiate(header: string | undefined): Encoding | undefined {
  const qualities = new Map<string, number>();

  for (const part of (header ?? "").split(",")) {
    const [rawName = "", ...params] = part.trim().split(";");
    const name = rawName.trim().toLowerCase();
    if (!name) continue;

    const weight = params
      .map((param) => param.trim())
      .find((param) => /^q=/i.test(param));
    const parsedQuality = weight === undefined ? 1 : Number(weight.slice(2));
    const quality = Number.isFinite(parsedQuality) && parsedQuality >= 0 && parsedQuality <= 1
      ? parsedQuality
      : 0;
    qualities.set(name, quality);
  }

  return ORDER
    .map((encoding, index) => ({
      encoding,
      index,
      quality: qualities.get(encoding) ?? qualities.get("*") ?? 0,
    }))
    .filter(({ quality }) => quality > 0)
    .sort((a, b) => b.quality - a.quality || a.index - b.index)[0]?.encoding;
}

const getHeader = (
  headers: Readonly<Record<string, string>>,
  name: string,
): string | undefined =>
  Object.entries(headers).find(([key]) => key.toLowerCase() === name)?.[1];

const addVary = (
  headers: Readonly<Record<string, string>>,
): Record<string, string> => {
  const key = Object.keys(headers).find((name) => name.toLowerCase() === "vary") ?? "vary";
  const current = headers[key];
  if (current === "*") return { ...headers };

  const values = (current ?? "").split(",").map((value) => value.trim()).filter(Boolean);
  if (values.some((value) => value.toLowerCase() === "accept-encoding")) {
    return { ...headers };
  }

  return { ...headers, [key]: [...values, "Accept-Encoding"].join(", ") };
};

const withoutHeader = (
  headers: Readonly<Record<string, string>>,
  name: string,
): Record<string, string> =>
  Object.fromEntries(
    Object.entries(headers).filter(([key]) => key.toLowerCase() !== name),
  );

type DataResponse = HttpResponse & Readonly<{
  body: Extract<HttpResponse["body"], { kind: "data" }>;
}>;

const contentType = (
  headers: Readonly<Record<string, string>>,
  fallback: string,
): string => getHeader(headers, "content-type") ?? fallback;

const isCompressibleData = (response: HttpResponse): response is DataResponse => {
  if (response.status < 200 || response.status === 204 || response.status === 205 || response.status === 304) {
    return false;
  }
  if (response.body.kind !== "data") return false;

  const type = contentType(response.headers, response.body.serializer.contentType)
    .split(";", 1)[0]!
    .trim()
    .toLowerCase();
  if (type === "text/event-stream") return false;
  if (type.startsWith("image/") && type !== "image/svg+xml") return false;
  return getHeader(response.headers, "content-encoding") === undefined;
};

const requestHeader = (ctx: Parameters<Middleware>[0], name: string): string | undefined =>
  Object.entries(ctx.headers).find(([key]) => key.toLowerCase() === name)?.[1];

const asBuffer = (value: string | Buffer): Buffer =>
  Buffer.isBuffer(value) ? value : Buffer.from(value, "utf8");

export const compression = (minBytes = 1024): Middleware => async (ctx, next) => {
  const response = await next();
  if (!isCompressibleData(response)) return response;

  const headers = addVary(response.headers);
  const encoding = negotiate(requestHeader(ctx, "accept-encoding"));
  const serialized = response.body.serializer.serialize(response.body.data);
  if (serialized === undefined) return { ...response, headers };
  const raw = asBuffer(serialized);
  if (encoding === undefined || raw.length < minBytes) {
    return { ...response, headers };
  }

  const packed = await zip[encoding](raw);
  ctx.metrics?.compressed?.(raw.length, packed.length);

  const compressedHeaders = withoutHeader(headers, "content-length");
  return {
    ...response,
    headers: { ...compressedHeaders, "content-encoding": encoding },
    body: {
      kind: "stream",
      stream: Readable.from([packed]),
      contentType: response.body.serializer.contentType,
    },
  };
};
