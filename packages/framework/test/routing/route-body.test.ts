import type { Buffer } from "node:buffer";
import { beforeEach, describe, expect, it } from "vitest";
import type { FrameworkConfig } from "../../src/config/types.ts";
import { json } from "../../src/http/responses.ts";
import type { Context, Controller, QueryParams } from "../../src/http/types.ts";
import { compose } from "../../src/middleware/compose.ts";
import type { Middleware } from "../../src/middleware/compose.ts";
import { errors } from "../../src/middleware/errors.ts";
import { Route } from "../../src/routing/route.ts";
import { object, oneOf, optional, withDefault } from "../../src/validation/composites.ts";
import type { Infer } from "../../src/validation/core.ts";
import { ValidationError } from "../../src/validation/errors.ts";
import { string } from "../../src/validation/scalars.ts";

const JourneyCreate = object({
  title: string({ min: 3 }),
  visibility: withDefault(oneOf(["public", "private"]), "private"),
});
type JourneyCreate = Infer<typeof JourneyCreate>;
const JourneyUpdate = object({ title: optional(string({ min: 3 })) });

const config: FrameworkConfig = {
  env: "test",
  server: { host: "127.0.0.1", port: 3000, trustProxy: false },  
  database: { url: "postgres://localhost/carnet" },
  auth: { jwtSecret: "x".repeat(32), tokenTtlSeconds: 3600, bcryptCost: 4 },
  cors: { enabled: false, origins: [] },
  uploads: { dir: "uploads", maxBytes: 1000, allowedTypes: [] },
  securityHeaders: {},
  rateLimit: { max: 100, windowMs: 60000 },
  body: { maxBytes: 1000 },
  api: { defaultVersion: 1 },
};

const query: QueryParams = {
  get: () => undefined,
  getAll: () => [],
  has: () => false,
  int: (_key, fallback) => fallback,
  toObject: () => ({}),
};

const fakeContext = (body: unknown): Context => ({
  method: "POST",
  path: "/v1/journeys",
  headers: {},
  ip: "127.0.0.1",
  params: {},
  query,
  body,
  files: {},
  route: { name: undefined, version: 1, pattern: "/v1/journeys" },
  allowedMethods: ["POST"],
  user: undefined,
  config,
  url: () => "",
  raw: { body: (async function* (): AsyncGenerator<Buffer> {})() },
});

// Contrôleur espion : il note les corps reçus.
const spy = () => {
  const received: unknown[] = [];
  const controller: Controller<{}, JourneyCreate> = ({ body }) => {
    received.push(body);
    return json({ created: true }, 201);
  };
  return { received, controller };
};

const declare = (
  method: "post" | "put" | "patch",
  controller: Controller<{}, JourneyCreate>,
  middleware: readonly Middleware[] = [],
) => {
  Route[method]("/journeys", controller, { body: JourneyCreate, middleware });
  const [route] = Route.freeze({ defaultVersion: 1 }).routes;
  if (!route) throw new Error("route absente de la table");
  return route;
};

const caught = async (run: () => unknown): Promise<unknown> => {
  try {
    await run();
  } catch (error) {
    return error;
  }
  return undefined;
};

beforeEach(() => Route.clear());

describe("Route.post / put / patch avec l'option body", () => {
  for (const method of ["post", "put", "patch"] as const) {
    it(`${method} : le contrôleur reçoit un corps validé, nettoyé et complété`, async () => {
      const { received, controller } = spy();
      const route = declare(method, controller);
      const response = await route.controller(fakeContext({ title: "Lisbonne", role: "admin" }));
      expect(response.status).toBe(201);
      expect(received).toEqual([{ title: "Lisbonne", visibility: "private" }]);
    });

    it(`${method} : corps invalide, ValidationError 422 et contrôleur jamais appelé`, async () => {
      const { received, controller } = spy();
      const route = declare(method, controller);
      const error = await caught(() => route.controller(fakeContext({ title: "a" })));
      expect(error instanceof ValidationError).toBe(true);
      expect(error instanceof ValidationError ? error.status : 0).toBe(422);
      expect(received.length).toBe(0);
    });
  }

  it("corps absent : refusé, contrôleur jamais appelé", async () => {
    const { received, controller } = spy();
    const route = declare("post", controller);
    const error = await caught(() => route.controller(fakeContext(undefined)));
    expect(error instanceof ValidationError).toBe(true);
    expect(received.length).toBe(0);
  });

  it("avec errors() : réponse 422 au format unique, champ par champ", async () => {
    const { received, controller } = spy();
    const route = declare("post", controller);
    const response = await compose([errors(() => undefined)], route.controller)(fakeContext({ title: "a" }));
    expect(response.status).toBe(422);
    expect(response.body.kind === "data" ? response.body.data : undefined).toEqual({
      error: {
        code: "VALIDATION_FAILED",
        message: "Données invalides",
        details: [{ path: "title", code: "min", message: "au moins 3 caractères" }],
      },
    });
    expect(received.length).toBe(0);
  });

  it("les middlewares de la route passent avant la validation (401 avant 422)", async () => {
    const { received, controller } = spy();
    const deny: Middleware = () => json({ error: { code: "UNAUTHENTICATED" } }, 401);
    const route = declare("post", controller, [deny]);
    const response = await compose(route.middleware, route.controller)(fakeContext({ title: "a" }));
    expect(response.status).toBe(401);
    expect(received.length).toBe(0);
  });

  it("sans option body : le contrôleur reçoit le corps brut, comme avant", async () => {
    const received: unknown[] = [];
    Route.post("/raw", ({ body }) => {
      received.push(body);
      return json({ ok: true });
    });
    const [route] = Route.freeze({ defaultVersion: 1 }).routes;
    await route?.controller(fakeContext({ any: "thing" }));
    expect(received).toEqual([{ any: "thing" }]);
  });

  it("le type du schéma doit être celui du contrôleur (vérifié par npm run typecheck)", () => {
    const store: Controller<{}, JourneyCreate> = () => json({ ok: true });
    // @ts-expect-error JourneyUpdate n'est pas JourneyCreate
    Route.post("/wrong-schema", store, { body: JourneyUpdate });
    // @ts-expect-error un contrôleur qui attend JourneyCreate exige un schéma
    Route.post("/no-schema", store);
    expect(Route.freeze({ defaultVersion: 1 }).routes.length).toBe(2);
  });
});