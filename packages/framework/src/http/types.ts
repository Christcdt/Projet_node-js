import type { Buffer } from "node:buffer";
import type { Readable } from "node:stream";
import type { FrameworkConfig } from "../config/types.ts";
import type { Serializer } from "./serializers.ts";

export type { FrameworkConfig } from "../config/types.ts";
export type { Serializer } from "./serializers.ts";

export type HttpMethod =
  | "GET"
  | "HEAD"
  | "POST"
  | "PUT"
  | "PATCH"
  | "DELETE"
  | "OPTIONS";

export type QueryParams = Readonly<{
  get(key: string): string | undefined;
  getAll(key: string): readonly string[];
  has(key: string): boolean;
  int(key: string, fallback: number): number;
  toObject(): Readonly<Record<string, string>>;
}>;

export type StoredFile = Readonly<{
  name: string;
  type: string;
  size: number;
}>;

export type AuthUser = Readonly<{
  id: number;
  role: "user" | "admin";
}>;

export type RouteInfo = Readonly<{
  name: string | undefined;
  version: number | false;
  pattern: string;
}>;

export type Metrics = Readonly<{
  request?: (durationMs: number, status: number) => void;
  compressed?: (originalBytes: number, compressedBytes: number) => void;
  rateLimited?: () => void;
}>;

export type ResponseBody =
  | Readonly<{ kind: "empty" }>
  | Readonly<{ kind: "data"; data: unknown; serializer: Serializer }>
  | Readonly<{ kind: "stream"; stream: Readable; contentType: string }>;

export type Context<
  P = Readonly<Record<string, string>>,
  B = unknown,
> = Readonly<{
  method: HttpMethod;
  path: string;
  headers: Readonly<Record<string, string | undefined>>;
  ip: string;
  params: P;
  query: QueryParams;
  body: B;
  files: Readonly<Record<string, StoredFile>>;
  route: RouteInfo;
  allowedMethods: readonly HttpMethod[];
  user: AuthUser | undefined;
  config: FrameworkConfig;
  metrics?: Metrics;
  url(name: string, params?: Readonly<Record<string, string | number>>): string;
  raw: Readonly<{
    body: AsyncIterable<Buffer>;
  }>;
}>;

export type HttpResponse = Readonly<{
  status: number;
  headers: Readonly<Record<string, string>>;
  body: ResponseBody;
}>;

export type Controller<
  P = Readonly<Record<string, string>>,
  B = unknown,
> = (ctx: Context<P, B>) => HttpResponse | Promise<HttpResponse>;
