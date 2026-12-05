import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { Route } from "../../src/routing/route.ts";
import { auth, optionalAuth, role } from "../../src/middleware/auth.ts";
import { signToken } from "../../src/auth/token.ts";
import { json } from "../../src/http/responses.ts";
import { inject } from "../helpers/inject.ts";
import { testKernel, testConfig } from "../helpers/kernel.ts";

describe("SEC-03 — Middlewares auth(), optionalAuth() et role()", () => {
  const config = testConfig({
    auth: {
      jwtSecret: "un-secret-de-test-tres-long-pour-valider-les-32-caracteres",
      tokenTtlSeconds: 3600,
      bcryptCost: 4, 
    },
  });
  const secret = config.auth.jwtSecret;

  beforeEach(() => {
    Route.clear();

    Route.get("/protected", () => json({ message: "ok" }), { middleware: [auth()] });

    Route.get("/public", () => json({ message: "public" }), { middleware: [optionalAuth()] });

    Route.get("/admin", () => json({ message: "admin" }), {
      middleware: [auth(), role("admin")],
    });

    Route.get("/admin-role-only", () => json({ message: "admin" }), {
      middleware: [role("admin")],
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("absent : renvoie 401 si l'en-tête Authorization est manquant", async () => {
    const res = await inject(testKernel({ config }), { url: "/v1/protected" });

    expect(res.status).toBe(401);
    expect(res.headers["www-authenticate"]).toBe("Bearer");
  });

  it("expiré : renvoie 401 si le jeton est expiré", async () => {
    vi.useFakeTimers();

    const token = signToken({ id: 1, role: "user" }, secret, 60);
    vi.advanceTimersByTime(61_000); 

    const res = await inject(testKernel({ config }), {
      url: "/v1/protected",
      headers: { authorization: `Bearer ${token}` },
    });

    expect(res.status).toBe(401);
    const body = JSON.parse(res.text);
    expect(body.error.code).toBe("TOKEN_EXPIRED");
  });

  it("mauvais rôle : renvoie 403 si le rôle est insuffisant", async () => {
    const token = signToken({ id: 1, role: "user" }, secret, 3600);

    const res = await inject(testKernel({ config }), {
      url: "/v1/admin",
      headers: { authorization: `Bearer ${token}` },
    });

    expect(res.status).toBe(403);
    const body = JSON.parse(res.text);
    expect(body.error.code).toBe("FORBIDDEN");
  });

  it("accepté : renvoie 200 si le rôle est correct", async () => {
    const token = signToken({ id: 1, role: "admin" }, secret, 3600);

    const res = await inject(testKernel({ config }), {
      url: "/v1/admin",
      headers: { authorization: `Bearer ${token}` },
    });

    expect(res.status).toBe(200);
  });

  it("role : renvoie 401 si aucun utilisateur n'est présent", async () => {
    const res = await inject(testKernel({ config }), {
      url: "/v1/admin-role-only",
    });

    expect(res.status).toBe(401);
    const body = JSON.parse(res.text);
    expect(body.error.code).toBe("UNAUTHENTICATED");
  });

  it("optionalAuth : continue sans utilisateur si aucun jeton n'est fourni", async () => {
    const res = await inject(testKernel({ config }), {
      url: "/v1/public",
    });

    expect(res.status).toBe(200);
  });

  it("optionalAuth : renvoie 401 si un jeton invalide est fourni", async () => {
    const res = await inject(testKernel({ config }), {
      url: "/v1/public",
      headers: { authorization: "Bearer jeton.bidon.invalide" },
    });

    expect(res.status).toBe(401);
    const body = JSON.parse(res.text);
    expect(body.error.code).toBe("TOKEN_INVALID");
  });
});
