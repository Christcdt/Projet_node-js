import { Buffer } from "node:buffer";
import type { Server } from "node:http";
import type {
  FrameworkConfig,
  HttpMethod,
  HttpResponse,
  Metrics,
} from "../http/types.ts";
import type { Context } from "../http/types.ts";
import { HttpError } from "../http/errors.ts";
import { queryParams } from "../http/query.ts";
import { compose } from "../middleware/compose.ts";
import type { Middleware } from "../middleware/compose.ts";
import { Route } from "../routing/route.ts";
import type { BuiltRoute, RouteTable } from "../routing/route.ts";
import { resolve } from "../routing/resolve.ts";
import type { Resolution } from "../routing/resolve.ts";
import { buildUrl } from "../routing/url.ts";
import { nodeServer } from "./node-adapter.ts";

export type RawRequest = Readonly<{
  method: HttpMethod;
  url: string;
  headers: Readonly<Record<string, string | undefined>>;
  ip: string;
  body: AsyncIterable<Buffer>;
}>;

export type KernelDatabase = Readonly<{
  connect(url: string): unknown | Promise<unknown>;
  migrate?(directory: string): unknown | Promise<unknown>;
  close(): unknown | Promise<unknown>;
}>;

export type KernelOptions = Readonly<{
  config: FrameworkConfig;
  middleware?: readonly Middleware[];
  metrics?: Metrics;
  database?: KernelDatabase;
  migrations?: string;
  disposables?: readonly Readonly<{ dispose(): void }>[];
  createServer?: (dispatch: Dispatch) => Server;
}>;

export type Dispatch = (raw: RawRequest) => Promise<HttpResponse>;

export type Kernel = Readonly<{
  boot(): Promise<void>;
  stop(timeoutMs?: number): Promise<void>;
  handle(raw: RawRequest): Promise<HttpResponse>;
  table(): RouteTable;
}>;

const buildContext = (
  raw: RawRequest,
  table: RouteTable,
  config: FrameworkConfig,
  resolution: Resolution<BuiltRoute>,
  metrics?: Metrics,
): Context => {
  const qIndex = raw.url.indexOf("?");
  const search = qIndex === -1 ? "" : raw.url.slice(qIndex);
  const route =
    resolution.kind === "found" ? resolution.route.handler : undefined;
  return {
    method: raw.method,
    path: qIndex === -1 ? raw.url : raw.url.slice(0, qIndex),
    headers: raw.headers,
    ip: raw.ip,
    params: resolution.kind === "found" ? resolution.params : {},
    query: queryParams(search),
    body: undefined,
    files: {},
    route: {
      name: route?.name,
      version: route?.version ?? false,
      pattern: route?.path ?? "",
    },
    allowedMethods:
      resolution.kind === "found" || resolution.kind === "method-not-allowed"
        ? resolution.allow
        : [],
    user: undefined,
    config,
    ...(metrics === undefined ? {} : { metrics }),
    url: (name, values) => buildUrl(table, name, values),
    raw: { body: raw.body },
  };
};

export function createHandler(
  table: RouteTable,
  config: FrameworkConfig,
  globals: readonly Middleware[],
  metrics?: Metrics,
): Dispatch {
  return (raw) => {
    const qIndex = raw.url.indexOf("?");
    const path = qIndex === -1 ? raw.url : raw.url.slice(0, qIndex);
    const resolution = resolve<BuiltRoute>(table.tree, raw.method, path);
    const ctx = buildContext(raw, table, config, resolution, metrics);

    if (resolution.kind === "found") {
      const route = resolution.route.handler;
      return compose([...globals, ...route.middleware], route.controller)(ctx);
    }

    return compose(globals, () => {
      switch (resolution.kind) {
        case "method-not-allowed":
          throw new HttpError(
            405,
            "METHOD_NOT_ALLOWED",
            `Méthode ${raw.method} non autorisée sur ${path}`,
            [],
            { allow: resolution.allow.join(", ") },
          );
        case "bad-request":
          throw new HttpError(400, "BAD_REQUEST", resolution.message);
        default:
          throw new HttpError(404, "NOT_FOUND", `Aucune route pour ${path}`);
      }
    })(ctx);
  };
}

export function createKernel(options: KernelOptions): Kernel {
  let server: Server | undefined;
  let dispatch: Dispatch | undefined;
  let routeTable: RouteTable | undefined;
  const globals = options.middleware ?? [];
  const disposables = new Set(options.disposables ?? []);
  for (const middleware of globals) {
    if (middleware.dispose) {
      disposables.add(middleware as Middleware & Readonly<{ dispose(): void }>);
    }
  }
  let resourcesDisposed = false;

  const disposeResources = (): void => {
    if (resourcesDisposed) return;
    resourcesDisposed = true;
    disposables.forEach((disposable) => disposable.dispose());
  };

  const table = (): RouteTable => {
    routeTable ??= Route.freeze({
      defaultVersion: options.config.api.defaultVersion,
    });
    return routeTable;
  };

  const handle: Dispatch = (raw) => {
    dispatch ??= createHandler(table(), options.config, globals, options.metrics);
    return dispatch(raw);
  };

  async function boot(): Promise<void> {
    const factory = options.createServer ?? nodeServer;
    table();
    await options.database?.connect(options.config.database.url);
    if (options.migrations !== undefined) {
      if (!options.database?.migrate) {
        throw new Error("Les migrations sont configurées mais la base ne les prend pas en charge");
      }
      await options.database.migrate(options.migrations);
    }
    const s = factory(handle);
    server = s;
    await new Promise<void>((resolveListen, rejectListen) => {
      s.once("error", rejectListen);
      s.listen(
        options.config.server.port,
        options.config.server.host,
        () => resolveListen(),
      );
    });
  }

  async function stop(timeoutMs = 10_000): Promise<void> {
    const s = server;
    if (!s) {
      disposeResources();
      return;
    }
    server = undefined;
    try {
      const closed = new Promise<void>((ok) => s.close(() => ok()));
      s.closeIdleConnections();
      const timer = setTimeout(() => s.closeAllConnections(), timeoutMs);
      timer.unref();
      try {
        await closed;
        await options.database?.close();
      } finally {
        clearTimeout(timer);
      }
    } finally {
      disposeResources();
    }
  }

  return { boot, stop, handle, table };
}
