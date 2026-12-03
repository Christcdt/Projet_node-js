import { Buffer } from "node:buffer";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { errorBody } from "../http/errors.ts";
import { json } from "../http/responses.ts";
import type { HttpMethod, HttpResponse } from "../http/types.ts";
import type { Dispatch, RawRequest } from "./kernel.ts";

const hasHeader = (headers: Readonly<Record<string, string>>, name: string): boolean =>
  Object.keys(headers).some((header) => header.toLowerCase() === name);

export async function writeResponse(
  res: ServerResponse,
  pending: Promise<HttpResponse>,
  method?: HttpMethod,
): Promise<void> {
  let out: HttpResponse;
  let payload: string | Buffer | undefined;

  try {
    out = await pending;
    payload = out.body.kind === "data"
      ? out.body.serializer.serialize(out.body.data)
      : undefined;
  } catch {
    const body = errorBody("INTERNAL_ERROR", "Erreur interne");
    out = json(body, 500);
    payload = JSON.stringify(body);
  }

  if (out.body.kind === "data" && payload === undefined) {
    out = { status: 204, headers: out.headers, body: { kind: "empty" } };
  }

  if (res.headersSent || res.writableEnded) {
    if (out.body.kind === "stream") out.body.stream.destroy();
    return;
  }

  const contentType = out.body.kind === "data"
    ? out.body.serializer.contentType
    : out.body.kind === "stream"
      ? out.body.contentType
      : undefined;
  const headers: Record<string, string> = {
    ...(contentType ? { "content-type": contentType } : {}),
    ...out.headers,
  };

  if (
    method === "HEAD" &&
    payload !== undefined &&
    !hasHeader(headers, "content-length")
  ) {
    headers["content-length"] = String(
      Buffer.isBuffer(payload) ? payload.byteLength : Buffer.byteLength(payload),
    );
  }

  res.writeHead(out.status, headers);

  if (out.body.kind === "stream") {
    const stream = out.body.stream;
    if (method === "HEAD") {
      stream.destroy();
      res.end();
      return;
    }

    res.on("close", () => {
      if (!res.writableFinished) stream.destroy();
    });
    stream.on("error", () => res.destroy());
    stream.pipe(res);
    return;
  }

  res.end(method === "HEAD" ? undefined : payload);
}

export const toRawRequest = (req: IncomingMessage): RawRequest => {
  const headers: Record<string, string | undefined> = {};
  for (const [name, value] of Object.entries(req.headers)) {
    headers[name] = Array.isArray(value) ? value.join(", ") : value;
  }
  return {
    method: (req.method ?? "GET") as HttpMethod,
    url: req.url ?? "/",
    headers,
    ip: req.socket.remoteAddress ?? "",
    body: req,
  };
};

export const nodeServer = (dispatch: Dispatch): Server =>
  createServer((req, res) => {
    const raw = toRawRequest(req);
    void writeResponse(res, dispatch(raw), raw.method);
  });
