import { Readable } from "node:stream";
import { Buffer } from "node:buffer";
import type { Kernel } from "../../src/kernel/kernel.ts";
import type { HttpMethod } from "../../src/http/types.ts";

export type InjectRequest = Readonly<{
  method?: HttpMethod;
  url: string;
  headers?: Readonly<Record<string, string>>;
  body?: unknown;
  ip?: string;
}>;

export type InjectResponse = Readonly<{
  status: number;
  headers: Readonly<Record<string, string>>;
  text: string;
}>;

export async function inject(
  kernel: Kernel,
  req: InjectRequest,
): Promise<InjectResponse> {
  const payload =
    req.body === undefined ? [] : [Buffer.from(JSON.stringify(req.body))];
  const res = await kernel.handle({
    method: req.method ?? "GET",
    url: req.url,
    headers: { "content-type": "application/json", ...req.headers },
    ip: req.ip ?? "127.0.0.1",
    body: Readable.from(payload),
  });

  let bytes: Buffer;
  if (res.body.kind === "data") {
    const serialized = res.body.serializer.serialize(res.body.data);
    bytes = serialized === undefined
      ? Buffer.alloc(0)
      : Buffer.isBuffer(serialized)
        ? serialized
        : Buffer.from(serialized, "utf8");
  } else if (res.body.kind === "stream") {
    const chunks: Buffer[] = [];
    for await (const chunk of res.body.stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    bytes = Buffer.concat(chunks);
  } else {
    bytes = Buffer.alloc(0);
  }

  return { status: res.status, headers: res.headers, text: bytes.toString("utf8") };
}
