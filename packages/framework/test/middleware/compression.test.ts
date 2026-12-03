import { Buffer } from "node:buffer";
import { Readable } from "node:stream";
import {
  brotliDecompress as brotliDecompressCallback,
  gunzip as gunzipCallback,
  inflate as inflateCallback,
} from "node:zlib";
import { promisify } from "node:util";
import { describe, expect, it, vi } from "vitest";
import { compression, negotiate } from "../../src/index.ts";
import { compose } from "../../src/middleware/compose.ts";
import type { Context, HttpResponse, Serializer } from "../../src/http/types.ts";

const gunzip = promisify(gunzipCallback);
const brotliDecompress = promisify(brotliDecompressCallback);
const inflate = promisify(inflateCallback);

const serializer = (contentType = "text/plain; charset=utf-8"): Serializer => ({
  contentType,
  serialize: (data) => String(data),
});

const dataResponse = (
  data: unknown,
  options: { status?: number; contentType?: string; headers?: Record<string, string> } = {},
): HttpResponse => ({
  status: options.status ?? 200,
  headers: options.headers ?? {},
  body: {
    kind: "data",
    data,
    serializer: serializer(options.contentType),
  },
});

const context = (headers: Context["headers"] = {}, metrics?: Context["metrics"]): Context =>
  ({ headers, metrics }) as Context;

const runCompression = (
  response: HttpResponse,
  requestContext: Context,
  minBytes = 1024,
) => compose([compression(minBytes)], () => response)(requestContext);

const streamBytes = async (response: HttpResponse): Promise<Buffer> => {
  if (response.body.kind !== "stream") throw new Error("Expected a compressed stream");
  const chunks: Buffer[] = [];
  for await (const chunk of response.body.stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
};

describe("negotiate", () => {
  it("chooses an accepted encoding, respecting quality values and wildcards", () => {
    expect(negotiate("gzip;q=0, deflate")).toBe("deflate");
    expect(negotiate("br;q=0, *;q=0.5")).toBe("gzip");
    expect(negotiate("gzip;q=0, deflate;q=0")).toBeUndefined();
    expect(negotiate("gzip;q=bogus, deflate;q=1.5")).toBeUndefined();
    expect(negotiate("gzip;q=-0.1, deflate;q=0.8")).toBe("deflate");
    expect(negotiate(undefined)).toBeUndefined();
  });
});

describe("compression middleware", () => {
  it("compresses large bodies, preserves Vary, and records compression metrics", async () => {
    const compressed = vi.fn();
    const original = "journal entry ".repeat(300);
    const response = await runCompression(
      dataResponse(original, { headers: { vary: "Origin", "content-length": "4200" } }),
      context({ "accept-encoding": "gzip" }, { compressed }),
    );

    expect(response.headers["content-encoding"]).toBe("gzip");
    expect(response.headers.vary).toBe("Origin, Accept-Encoding");
    expect(response.headers["content-length"]).toBeUndefined();
    expect(response.body.kind).toBe("stream");
    expect((await gunzip(await streamBytes(response))).toString("utf8")).toBe(original);
    expect(compressed).toHaveBeenCalledWith(Buffer.byteLength(original), expect.any(Number));
  });

  it("adds Vary to eligible small responses without compressing them", async () => {
    const response = await runCompression(
      dataResponse("x".repeat(200)),
      context({ "accept-encoding": "gzip" }),
    );

    expect(response.headers.vary).toBe("Accept-Encoding");
    expect(response.headers["content-encoding"]).toBeUndefined();
    expect(response.body.kind).toBe("data");
  });

  it("leaves JSON undefined for the adapter to turn into a 204", async () => {
    const response = await runCompression(
      {
        status: 200,
        headers: {},
        body: {
          kind: "data",
          data: undefined,
          serializer: {
            contentType: "application/json; charset=utf-8",
            serialize: (data) => JSON.stringify(data),
          },
        },
      },
      context({ "accept-encoding": "gzip" }),
    );

    expect(response.status).toBe(200);
    expect(response.body.kind).toBe("data");
    expect(response.headers.vary).toBe("Accept-Encoding");
  });

  it("does not duplicate an existing Accept-Encoding Vary value", async () => {
    const response = await runCompression(
      dataResponse("small", { headers: { Vary: "Origin, accept-encoding" } }),
      context(),
    );

    expect(response.headers.Vary).toBe("Origin, accept-encoding");
  });

  it("preserves a wildcard Vary header", async () => {
    const response = await runCompression(
      dataResponse("small", { headers: { vary: "*" } }),
      context(),
    );

    expect(response.headers.vary).toBe("*");
  });

  it.each([
    [101, "text/plain"],
    [204, "text/plain"],
    [205, "text/plain"],
    [304, "text/plain"],
    [200, "text/event-stream"],
    [200, "image/png"],
  ])("skips status %i with content type %s", async (status, contentType) => {
    const response = await runCompression(
      dataResponse("x".repeat(2000), { status, contentType }),
      context({ "accept-encoding": "gzip" }),
    );

    expect(response.headers.vary).toBeUndefined();
    expect(response.headers["content-encoding"]).toBeUndefined();
    expect(response.body.kind).toBe("data");
  });

  it("keeps streams unchanged", async () => {
    const response: HttpResponse = {
      status: 200,
      headers: {},
      body: {
        kind: "stream",
        stream: Readable.from(["events"]),
        contentType: "text/event-stream",
      },
    };

    const result = await runCompression(response, context({ "accept-encoding": "gzip" }));

    expect(result).toBe(response);
  });

  it("uses a response Content-Type header and skips already encoded bodies", async () => {
    const image = await runCompression(
      dataResponse("x".repeat(2000), {
        headers: { "Content-Type": "image/png" },
      }),
      context({ "accept-encoding": "gzip" }),
    );
    const encoded = await runCompression(
      dataResponse("x".repeat(2000), {
        headers: { "content-encoding": "br" },
      }),
      context({ "accept-encoding": "gzip" }),
    );

    expect(image.headers.vary).toBeUndefined();
    expect(encoded.headers.vary).toBeUndefined();
    expect(encoded.headers["content-encoding"]).toBe("br");
  });

  it("compresses byte serializers and supports Brotli and deflate", async () => {
    const raw = Buffer.from("byte payload ".repeat(200));
    const response: HttpResponse = {
      status: 200,
      headers: {},
      body: {
        kind: "data",
        data: raw,
        serializer: {
          contentType: "text/plain",
          serialize: (data) => data as Buffer,
        },
      },
    };

    const brotliResponse = await runCompression(
      response,
      context({ "Accept-Encoding": "br" }),
    );
    const deflateResponse = await runCompression(
      response,
      context({ "accept-encoding": "deflate" }, {}),
    );

    expect(brotliResponse.headers["content-encoding"]).toBe("br");
    expect(await brotliDecompress(await streamBytes(brotliResponse))).toEqual(raw);
    expect(deflateResponse.headers["content-encoding"]).toBe("deflate");
    expect(await inflate(await streamBytes(deflateResponse))).toEqual(raw);
  });

  it("compresses SVG and accepts a zero byte threshold", async () => {
    const response = await runCompression(
      dataResponse("<svg></svg>", { contentType: "image/svg+xml" }),
      context({ "accept-encoding": "gzip" }),
      0,
    );

    expect(response.headers["content-encoding"]).toBe("gzip");
  });
});
