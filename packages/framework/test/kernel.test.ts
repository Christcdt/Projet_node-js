import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Readable } from "node:stream";
import http from "node:http";
import net from "node:net";
import { createKernel } from "../src/kernel/kernel.ts";
import type { Kernel } from "../src/kernel/kernel.ts";
import { nodeServer, toRawRequest } from "../src/kernel/node-adapter.ts";
import type { IncomingMessage } from "node:http";
import { Route } from "../src/routing/route.ts";
import { json } from "../src/http/responses.ts";
import { errors } from "../src/middleware/errors.ts";
import type { FrameworkConfig, HttpResponse } from "../src/http/types.ts";
import type { Middleware } from "../src/middleware/compose.ts";
import { inject } from "./helpers/inject.ts";

const config = (port = 0): FrameworkConfig =>
  ({
    env: "test",
    server: { host: "127.0.0.1", port },
    database: { url: "postgres://test" },
    auth: { jwtSecret: "s", tokenTtlSeconds: 1, bcryptCost: 1 },
    cors: { enabled: false, origins: [] },
    uploads: { dir: "/tmp", maxBytes: 1, allowedTypes: [] },
    securityHeaders: {},
    rateLimit: { max: 1, windowMs: 1 },
    body: { maxBytes: 1024 },
    api: { defaultVersion: 1 },
  }) as FrameworkConfig;

const testKernel = (
  middleware: readonly Middleware[] = [errors()],
): Kernel => createKernel({ config: config(), middleware });

beforeEach(() => {
  Route.clear();
});

let running: Kernel | undefined;
afterEach(async () => {
  await running?.stop(50);
  running = undefined;
});

test("handle resolves routes, passes query and params, url() works in ctx", async () => {
  Route.get("/journeys/{journeyId}", (ctx) =>
    json({
      id: ctx.params["journeyId"],
      page: ctx.query.int("page", 1),
      self: ctx.url("journeys.show", { journeyId: "x y" }),
      pattern: ctx.route.pattern,
      version: ctx.route.version,
    }),
  ).name("journeys.show");

  const res = await inject(testKernel(), {
    url: "/v1/journeys/7?page=3&q=a%20b",
  });
  expect(res.status).toBe(200);
  expect(JSON.parse(res.text)).toEqual({
    id: "7",
    page: 3,
    self: "/v1/journeys/x%20y",
    pattern: "/v1/journeys/{journeyId}",
    version: 1,
  });
});

test("404 and 405 run global middlewares and produce the unique error format", async () => {
  const log: string[] = [];
  const tag: Middleware = (_ctx, next) => {
    log.push("global");
    return next();
  };
  Route.get("/a", () => json(null));
  Route.get("/a/{id}", () => json(null));

  const kernel = testKernel([tag, errors()]);
  const notFound = await inject(kernel, { url: "/v1/nope" });
  expect(notFound.status).toBe(404);
  expect(JSON.parse(notFound.text).error.code).toBe("NOT_FOUND");

  const notAllowed = await inject(kernel, { url: "/v1/a", method: "POST" });
  expect(notAllowed.status).toBe(405);
  expect(notAllowed.headers["allow"]).toBe("GET, HEAD");

  const badRequest = await inject(kernel, { url: "/v1/a/%ZZ" });
  expect(badRequest.status).toBe(400);
  expect(JSON.parse(badRequest.text).error.code).toBe("BAD_REQUEST");
  expect(log).toEqual(["global", "global", "global"]);
});

test("global then group then route middleware order through inject", async () => {
  const order: string[] = [];
  const tag =
    (n: string): Middleware =>
    (_ctx, next) => {
      order.push(n);
      return next();
    };

  Route.group({ prefix: "/a", middleware: [tag("g1")] }, () => {
    Route.group({ prefix: "/b", middleware: [tag("g2")] }, () => {
      Route.get("/c", () => json(null), { middleware: [tag("r")] });
    });
  });

  await inject(testKernel([tag("k1"), tag("k2"), errors()]), {
    url: "/v1/a/b/c",
  });
  expect(order).toEqual(["k1", "k2", "g1", "g2", "r"]);
});

test("inject returns stream bodies and empty bodies", async () => {
  Route.get("/stream", () => ({
    status: 200,
    headers: {},
    body: {
      kind: "stream",
      stream: Readable.from([Buffer.from("abc"), Buffer.from("def")]),
      contentType: "text/plain",
    },
  }));
  Route.get("/empty", () => ({ status: 204, headers: {}, body: { kind: "empty" } }));

  const kernel = testKernel();
  const stream = await inject(kernel, { url: "/v1/stream" });
  expect(stream.text).toBe("abcdef");
  const empty = await inject(kernel, { url: "/v1/empty" });
  expect(empty.status).toBe(204);
  expect(empty.text).toBe("");
});

test("boot connects the database, serves real HTTP on port 0, stop is graceful", async () => {
  const events: string[] = [];
  Route.get("/ping", () => json({ ok: true }));

  let server: http.Server | undefined;
  const kernel = createKernel({
    config: config(),
    middleware: [errors()],
    database: {
      connect: () => void events.push("db:connect"),
      close: () => void events.push("db:close"),
    },
    disposables: [{ dispose: () => void events.push("dispose") }],
    createServer: (dispatch) => {
      server = nodeServer(dispatch);
      return server;
    },
  });
  running = kernel;

  await kernel.boot();
  expect(events).toEqual(["db:connect"]);
  const address = server?.address();
  const port = typeof address === "object" && address ? address.port : 0;
  expect(port).toBeGreaterThan(0);

  const body = await new Promise<string>((resolveBody, rejectBody) => {
    http.get(`http://127.0.0.1:${port}/v1/ping`, (res) => {
      let data = "";
      res.on("data", (chunk: Buffer) => (data += chunk.toString()));
      res.on("end", () => resolveBody(data));
    }).on("error", rejectBody);
  });
  expect(JSON.parse(body)).toEqual({ ok: true });

  await kernel.stop(50);
  expect(events).toEqual(["db:connect", "db:close", "dispose"]);
  await kernel.stop();
});

test("stop forces pending connections after the timeout", async () => {
  Route.get("/ping", () => json({ ok: true }));

  let server: http.Server | undefined;
  const kernel = createKernel({
    config: config(),
    middleware: [errors()],
    createServer: (dispatch) => {
      server = nodeServer(dispatch);
      return server;
    },
  });
  running = kernel;
  await kernel.boot();
  const address = server?.address();
  const port = typeof address === "object" && address ? address.port : 0;

  const socket = new net.Socket();
  socket.on("error", () => {});
  await new Promise<void>((ok) => socket.connect(port, "127.0.0.1", ok));

  const started = Date.now();
  await kernel.stop(30);
  expect(Date.now() - started).toBeLessThan(5000);
  socket.destroy();
});

test("toRawRequest normalizes headers, joins arrays and applies fallbacks", () => {
  const raw = toRawRequest({
    method: "POST",
    url: "/x",
    headers: { "x-multi": ["a", "b"], host: "h", "x-undef": undefined },
    socket: { remoteAddress: "10.0.0.1" },
  } as unknown as IncomingMessage);
  expect(raw.headers["x-multi"]).toBe("a, b");
  expect(raw.headers["x-undef"]).toBeUndefined();
  expect(raw.ip).toBe("10.0.0.1");

  const minimal = toRawRequest({
    headers: {},
    socket: {},
  } as unknown as IncomingMessage);
  expect(minimal.method).toBe("GET");
  expect(minimal.url).toBe("/");
  expect(minimal.ip).toBe("");
});

test("boot uses nodeServer by default and duplicate names abort it", async () => {
  Route.get("/a", () => json(null)).name("dup");
  Route.get("/b", () => json(null)).name("dup");
  const kernel = createKernel({ config: config() });
  await expect(kernel.boot()).rejects.toThrow("Nom de route dupliqué");

  Route.clear();
  Route.get("/ping", () => json({ ok: true }));
  const kernel2 = createKernel({ config: config() });
  running = kernel2;
  await kernel2.boot();
  await kernel2.stop(50);
});

test("couvre les méthodes restantes du kernel", async () => {
  const kernel = createKernel({ config: config() });
  await kernel.stop();
});
