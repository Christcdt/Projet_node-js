import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Route, createKernel, createMetrics, signToken, validateConfig } from "@carnet/framework";
import type { Executor, FrameworkConfig, HttpResponse, Kernel } from "@carnet/framework";
import { auth, errors, rateLimit, role } from "@carnet/framework/middlewares";
import { HEALTH_ROUTE, METRICS_ROUTE, isSystemRoute, systemControllers } from "../src/controllers/system.ts";

const SECRET = "x".repeat(32);

const testConfig = (rateLimitMax = "100"): FrameworkConfig =>
  validateConfig({
    env: "test",
    server: { host: "127.0.0.1", port: "3000", trustProxy: "false" },
    database: { url: "postgres://localhost/carnet" },
    auth: { jwtSecret: SECRET, tokenTtlSeconds: "3600", bcryptCost: "4" },
    cors: { enabled: "false" },
    uploads: { dir: "uploads", maxBytes: "1000", allowedTypes: "image/png" },
    securityHeaders: { "X-Frame-Options": "DENY" },
    rateLimit: { max: rateLimitMax, windowMs: "60000" },
    body: { maxBytes: "10000" },
    api: { defaultVersion: "1" },
  });

const dataOf = (response: HttpResponse): unknown => (response.body.kind === "data" ? response.body.data : undefined);

const upDb: Executor = { query: async () => ({ rows: [{ "?column?": 1 }] }) };
const downDb: Executor = { query: async () => { throw new Error("connexion refusée : secret-interne"); } };
const hangingDb: Executor = { query: () => new Promise(() => {}) };

describe("GET /health", () => {
  it("200 { status: ok, db: up } quand la base répond", async () => {
    const response = await systemControllers(upDb, createMetrics()).health(contextStub());
    expect(response.status).toBe(200);
    expect(dataOf(response)).toEqual({ status: "ok", db: "up" });
  });

  it("503 { status: unavailable, db: down } quand la base est arrêtée, sans fuite de détail", async () => {
    const response = await systemControllers(downDb, createMetrics()).health(contextStub());
    expect(response.status).toBe(503);
    expect(dataOf(response)).toEqual({ status: "unavailable", db: "down" });
    expect(JSON.stringify(response).includes("secret-interne")).toBe(false);
  });

  it("503 aussi quand la base ne répond jamais : /health n'attend pas plus que le délai", async () => {
    const started = Date.now();
    const response = await systemControllers(hangingDb, createMetrics(), { healthTimeoutMs: 30 }).health(contextStub());
    expect(response.status).toBe(503);
    expect(Date.now() - started < 1000).toBe(true);
  });
});

describe("avec le noyau : /metrics réservé à l'admin, /health et /metrics hors limite de débit", () => {
  let kernel: Kernel | undefined;

  beforeEach(() => Route.clear());
  afterEach(async () => {
    await kernel?.stop();
    kernel = undefined;
  });

  const boot = (db: Executor, rateLimitMax = "100") => {
    const metrics = createMetrics();
    const system = systemControllers(db, metrics);
    Route.get("/health", system.health, { version: false }).name(HEALTH_ROUTE);
    Route.get("/metrics", system.metrics, { version: false, middleware: [auth(), role("admin")] }).name(METRICS_ROUTE);
    kernel = createKernel({
      config: testConfig(rateLimitMax),
      metrics,
      middleware: [errors(() => undefined), rateLimit({ skip: isSystemRoute })],
    });
    return { kernel, metrics };
  };

  const get = (k: Kernel, url: string, token?: string) =>
    k.handle({
      method: "GET",
      url,
      headers: token === undefined ? {} : { authorization: `Bearer ${token}` },
      ip: "10.0.0.1",
      body: Readable.from([]),
    });

  const tokenFor = (roleName: "user" | "admin") => signToken({ id: 1, role: roleName }, SECRET, 3600);

  it("/metrics : 401 sans jeton, 403 pour un utilisateur, 200 pour un admin", async () => {
    const { kernel: k, metrics } = boot(upDb);
    metrics.request(12, 200);
    expect((await get(k, "/metrics")).status).toBe(401);
    expect((await get(k, "/metrics", tokenFor("user"))).status).toBe(403);
    const ok = await get(k, "/metrics", tokenFor("admin"));
    expect(ok.status).toBe(200);
    expect(dataOf(ok)).toEqual(metrics.snapshot());
  });

  it("une rafale épuise le quota des autres routes, mais ne bloque ni /health ni /metrics", async () => {
    const { kernel: k } = boot(upDb, "2");
    const burst: number[] = [];
    for (let i = 0; i < 3; i++) burst.push((await get(k, "/v1/missing")).status);
    expect(burst).toEqual([404, 404, 429]);

    const admin = tokenFor("admin");
    const after: number[] = [];
    for (let i = 0; i < 3; i++) {
      after.push((await get(k, "/health")).status, (await get(k, "/metrics", admin)).status);
    }
    expect(after).toEqual([200, 200, 200, 200, 200, 200]);
  });

  it("/health répond 503 quand la base est arrêtée", async () => {
    const { kernel: k } = boot(downDb);
    expect((await get(k, "/health")).status).toBe(503);
  });
});

// Un contexte minimal : les contrôleurs d'état ne lisent rien dans la requête.
function contextStub(): Parameters<ReturnType<typeof systemControllers>["health"]>[0] {
  return {
    method: "GET", path: "/health", headers: {}, ip: "127.0.0.1", params: {},
    query: { get: () => undefined, getAll: () => [], has: () => false, int: (_k, f) => f, toObject: () => ({}) },
    body: undefined, files: {}, route: { name: HEALTH_ROUTE, version: false, pattern: "/health" },
    allowedMethods: ["GET"], user: undefined, config: testConfig(), url: () => "", raw: { body: Readable.from([]) },
  };
}