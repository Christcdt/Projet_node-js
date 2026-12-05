import { expect, it, vi } from "vitest";
import { Readable } from "node:stream";
import { json } from "../../src/http/responses.ts";
import type { Context, HttpResponse } from "../../src/http/types.ts";
import { cors } from "../../src/middleware/cors.ts";

const context = (patch: Partial<Context> = {}): Context => ({
  method: "GET",
  path: "/v1/items",
  headers: {},
  ip: "127.0.0.1",
  params: {},
  query: {} as Context["query"],
  body: undefined,
  files: {},
  route: { name: undefined, version: 1, pattern: "/items" },
  allowedMethods: ["GET", "POST"],
  user: undefined,
  config: {
    cors: { enabled: true, origins: ["https://client.test"] },
  } as unknown as Context["config"],
  url: () => "/",
  raw: { body: Readable.from([]) },
  ...patch,
});

it("passe la requête si CORS est désactivé ou si l’origine manque", async () => {
  const expected = json({ ok: true });
  const next = vi.fn(async () => expected);
  const middleware = cors();

  const disabled = await middleware(context({
    config: {
      cors: { enabled: false, origins: [] },
    } as unknown as Context["config"],
    headers: { origin: "https://client.test" },
  }), next);
  const withoutOrigin = await middleware(context(), next);

  expect(next).toHaveBeenCalledTimes(2);
  expect(disabled).toBe(expected);
  expect(withoutOrigin).toBe(expected);
  expect(disabled.headers).not.toHaveProperty("access-control-allow-origin");
  expect(withoutOrigin.headers).not.toHaveProperty("access-control-allow-origin");
});

it("refuse une origine non autorisée", async () => {
  const next = vi.fn(async () => json({ ok: true }));
  const middleware = cors();
  const response = await middleware(context({
    headers: { origin: "https://other.test" },
  }), next);
  const preflight = await middleware(context({
    method: "OPTIONS",
    headers: {
      origin: "https://other.test",
      "access-control-request-method": "POST",
    },
  }), next);

  for (const refused of [response, preflight]) {
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({
      kind: "data",
      data: {
        error: {
          code: "CORS_FORBIDDEN",
          message: "Origine non autorisée",
        },
      },
    });
    expect(refused.headers).not.toHaveProperty("access-control-allow-origin");
  }
  expect(next).not.toHaveBeenCalled();
});

it("ajoute les en-têtes CORS à la réponse d’une origine autorisée", async () => {
  const response = await cors()(context({
    headers: { origin: "https://client.test" },
  }), async () => ({
    ...json({ ok: true }),
    headers: { "x-result": "ok", Vary: "Accept-Encoding" },
  }));

  expect(response).toMatchObject({
    status: 200,
    headers: {
      "x-result": "ok",
      "access-control-allow-origin": "https://client.test",
      Vary: "Accept-Encoding, Origin",
    },
  });
});

it("renvoie Vary: Origin même avec un Vary générique et ne duplique pas Origin", async () => {
  const next = async () => ({ ...json({ ok: true }), headers: { vary: "*" } });
  const wildcard = await cors()(context({
    headers: { origin: "https://client.test" },
  }), next);
  const existingOrigin = await cors()(context({
    headers: { origin: "https://client.test" },
  }), async () => ({ ...json({ ok: true }), headers: { vary: "Origin" } }));

  expect(wildcard.headers.vary).toBe("Origin");
  expect(existingOrigin.headers.vary).toBe("Origin");
});

it("répond aux pré-vérifications CORS avec les méthodes permises", async () => {
  const next = vi.fn(async (): Promise<HttpResponse> => json({ ok: true }));
  const response = await cors()(context({
    method: "OPTIONS",
    headers: {
      origin: "https://client.test",
      "access-control-request-method": "POST",
    },
  }), next);

  expect(response).toEqual({
    status: 204,
    headers: {
      "access-control-allow-origin": "https://client.test",
      vary: "Origin",
      "access-control-allow-methods": "GET, POST",
      "access-control-allow-headers": "authorization, content-type",
      "access-control-max-age": "600",
    },
    body: { kind: "empty" },
  });
  expect(next).not.toHaveBeenCalled();
});

it("passe une requête OPTIONS qui ne contient pas de pré-vérification", async () => {
  const next = vi.fn(async () => json({ ok: true }));
  const response = await cors()(context({
    method: "OPTIONS",
    headers: { origin: "https://client.test" },
  }), next);

  expect(next).toHaveBeenCalledOnce();
  expect(response.headers["access-control-allow-origin"])
    .toBe("https://client.test");
});
