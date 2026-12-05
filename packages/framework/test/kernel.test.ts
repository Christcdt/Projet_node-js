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
import { cors } from "../src/middleware/cors.ts";
import { securityHeaders } from "../src/middleware/security-headers.ts";
import type { FrameworkConfig, HttpResponse } from "../src/http/types.ts";
import type { Middleware } from "../src/middleware/compose.ts";
import { inject } from "./helpers/inject.ts";

const config = (port = 0): FrameworkConfig =>
  ({
    env: "test",
    server: { host: "127.0.0.1", port, trustProxy: false },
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
    migrations: "/migrations",
    database: {
      connect: () => void events.push("db:connect"),
      migrate: () => void events.push("db:migrate"),
      close: () => void events.push("db:close"),
    },
    disposables: [{ dispose: () => void events.push("dispose") }],
    createServer: (dispatch) => {
      events.push("server:create");
      server = nodeServer(dispatch);
      return server;
    },
  });
  running = kernel;

  await kernel.boot();
  expect(events).toEqual(["db:connect", "db:migrate", "server:create"]);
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
  expect(events).toEqual(["db:connect", "db:migrate", "server:create", "db:close", "dispose"]);
  await kernel.stop();
});

test("boot refuse d'écouter si les migrations sont configurées sans base compatible", async () => {
  const kernel = createKernel({
    config: config(),
    migrations: "/migrations",
    database: { connect: () => undefined, close: () => undefined },
  });

  await expect(kernel.boot()).rejects.toThrow("Les migrations sont configurées");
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

test("le préflight utilise les méthodes de la route même si OPTIONS est déclaré", async () => {
  Route.get("/items", () => json({ method: "GET" }));
  Route.post("/items", () => json({ method: "POST" }));
  Route.options("/items", () => json({ method: "OPTIONS" }));

  const kernel = createKernel({
    config: {
      ...config(),
      cors: { enabled: true, origins: ["https://client.test"] },
    },
    middleware: [cors(), errors()],
  });
  const response = await inject(kernel, {
    method: "OPTIONS",
    url: "/v1/items",
    headers: {
      origin: "https://client.test",
      "access-control-request-method": "POST",
    },
  });

  expect(response.status).toBe(204);
  expect(response.headers["access-control-allow-methods"])
    .toBe("GET, HEAD, OPTIONS, POST");

  const missingRoute = await inject(kernel, {
    method: "OPTIONS",
    url: "/v1/missing",
    headers: {
      origin: "https://client.test",
      "access-control-request-method": "POST",
    },
  });
  expect(missingRoute.status).toBe(404);
  expect(missingRoute.headers).not.toHaveProperty("access-control-allow-methods");
  expect(missingRoute.headers["access-control-allow-origin"])
    .toBe("https://client.test");
});

test("CORS ajoute ses en-têtes aux réponses d’erreur pour une origine autorisée", async () => {
  Route.get("/items", () => json({ ok: true }));
  Route.get("/explode", () => {
    throw new Error("Échec contrôleur");
  });

  const kernel = createKernel({
    config: {
      ...config(),
      cors: { enabled: true, origins: ["https://client.test"] },
    },
    middleware: [cors(), errors(() => {})],
  });
  const headers = { origin: "https://client.test" };
  const notFound = await inject(kernel, { url: "/v1/missing", headers });
  const methodNotAllowed = await inject(kernel, {
    method: "POST",
    url: "/v1/items",
    headers,
  });
  const internalError = await inject(kernel, { url: "/v1/explode", headers });

  for (const response of [notFound, methodNotAllowed, internalError]) {
    expect(response.headers["access-control-allow-origin"])
      .toBe("https://client.test");
    expect(response.headers.vary).toBe("Origin");
  }
  expect(notFound.status).toBe(404);
  expect(methodNotAllowed.status).toBe(405);
  expect(internalError.status).toBe(500);
  expect(JSON.parse(internalError.text).error.code).toBe("INTERNAL_ERROR");
});

test("les en-têtes de sécurité sont présents sur les réponses 200, 404 et 500", async () => {
  Route.get("/ok", () => ({
    ...json({ ok: true }),
    headers: { "x-frame-options": "SAMEORIGIN", "x-controller": "kept" },
  }));
  Route.get("/explode", () => {
    throw new Error("Échec contrôleur");
  });

  const configWithSecurityHeaders = {
    ...config(),
    securityHeaders: {
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
      "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
    },
  };
  const kernel = createKernel({
    config: configWithSecurityHeaders,
    middleware: [securityHeaders(), errors(() => {})],
  });

  const success = await inject(kernel, { url: "/v1/ok" });
  const notFound = await inject(kernel, { url: "/v1/missing" });
  const internalError = await inject(kernel, { url: "/v1/explode" });

  expect([success.status, notFound.status, internalError.status]).toEqual([200, 404, 500]);
  for (const response of [success, notFound, internalError]) {
    expect(response.headers["X-Content-Type-Options"]).toBe("nosniff");
    expect(response.headers["Referrer-Policy"]).toBe("no-referrer");
    expect(response.headers["Content-Security-Policy"])
      .toBe("default-src 'none'; frame-ancestors 'none'");
    expect(response.headers["Strict-Transport-Security"])
      .toBe("max-age=31536000; includeSubDomains");
  }
  expect(success.headers["x-frame-options"]).toBe("SAMEORIGIN");
  expect(success.headers["x-controller"]).toBe("kept");
});
