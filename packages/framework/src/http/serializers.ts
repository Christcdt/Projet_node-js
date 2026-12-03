import type { Buffer } from "node:buffer";
import type { HttpResponse } from "./types.ts";

export type Serializer = Readonly<{
  contentType: string;
  serialize: (data: unknown) => string | Buffer | undefined;
}>;

export const jsonSerializer: Serializer = {
  contentType: "application/json; charset=utf-8",
  serialize: (data) => JSON.stringify(data),
};

export const textSerializer: Serializer = {
  contentType: "text/plain; charset=utf-8",
  serialize: (data) => String(data),
};

export const htmlSerializer: Serializer = {
  contentType: "text/html; charset=utf-8",
  serialize: (data) => String(data),
};

export const respond = (
  data: unknown,
  serializer: Serializer,
  status = 200,
): HttpResponse => ({
  status,
  headers: {},
  body: { kind: "data", data, serializer },
});
