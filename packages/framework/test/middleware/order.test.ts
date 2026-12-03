import { beforeEach, expect, test } from "vitest";
import { errors } from "../../src/middleware/errors.ts";
import type { Middleware } from "../../src/middleware/compose.ts";
import { json } from "../../src/http/responses.ts";
import type { FrameworkConfig } from "../../src/http/types.ts";
import { createKernel } from "../../src/kernel/kernel.ts";
import { Route } from "../../src/routing/route.ts";
import { inject } from "../helpers/inject.ts";

const config = (): FrameworkConfig =>
  ({
    env: "test",
    server: { host: "127.0.0.1", port: 0 },
    database: { url: "postgres://test" },
    auth: { jwtSecret: "s", tokenTtlSeconds: 1, bcryptCost: 1 },
    cors: { enabled: false, origins: [] },
    uploads: { dir: "/tmp", maxBytes: 1, allowedTypes: [] },
    securityHeaders: {},
    rateLimit: { max: 1, windowMs: 1 },
    body: { maxBytes: 1024 },
    api: { defaultVersion: 1 },
  }) as FrameworkConfig;

const testKernel = (middleware: readonly Middleware[] = []) =>
  createKernel({ config: config(), middleware });

beforeEach(() => {
  Route.clear();
});

test("l’ordre est global, groupe externe, groupe interne, route", async () => {
  const log: string[] = [];
  const tag =
    (name: string): Middleware =>
    (_ctx, next) => {
      log.push(name);
      return next();
    };

  Route.group({ prefix: "/a", middleware: [tag("g1")] }, () => {
    Route.group({ prefix: "/b", middleware: [tag("g2")] }, () => {
      Route.get("/c", () => json(null), { middleware: [tag("r")] });
    });
  });

  await inject(testKernel([tag("k1"), tag("k2")]), {
    url: "/v1/a/b/c",
  });

  expect(log).toEqual(["k1", "k2", "g1", "g2", "r"]);
});

test("une route sans middleware répond normalement", async () => {
  Route.get("/plain", () => json({ ok: true }));

  const response = await inject(testKernel(), { url: "/v1/plain" });

  expect(response.status).toBe(200);
  expect(JSON.parse(response.text)).toEqual({ ok: true });
});

test("les middlewares globaux s’exécutent pour les réponses 404 et 405", async () => {
  const log: string[] = [];
  const global: Middleware = (_ctx, next) => {
    log.push("global");
    return next();
  };
  Route.get("/known", () => json(null));
  Route.get("/known/{id}", () => json(null));

  const kernel = testKernel([global, errors()]);
  const notFound = await inject(kernel, { url: "/v1/missing" });
  const notAllowed = await inject(kernel, {
    url: "/v1/known",
    method: "POST",
  });
  const badRequest = await inject(kernel, { url: "/v1/known/%ZZ" });

  expect(notFound.status).toBe(404);
  expect(JSON.parse(notFound.text).error.code).toBe("NOT_FOUND");
  expect(notAllowed.status).toBe(405);
  expect(notAllowed.headers["allow"]).toBe("GET, HEAD");
  expect(badRequest.status).toBe(400);
  expect(JSON.parse(badRequest.text).error.code).toBe("BAD_REQUEST");
  expect(log).toEqual(["global", "global", "global"]);
});
