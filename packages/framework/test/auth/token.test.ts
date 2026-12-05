import { describe, it, expect, vi, afterEach } from "vitest";
import jwt from "jsonwebtoken";
import { signToken, verifyToken } from "../../src/auth/token.ts";
import { HttpError } from "../../src/http/errors.ts";

describe("SEC-02 — Jetons signés et vérifiés", () => {
  // Le secret doit faire au moins 32 caractères pour être valide selon la config
  const secret = "un-secret-de-test-tres-long-pour-valider-les-32-caracteres";
  const wrongSecret = "un-autre-secret-tout-aussi-long-mais-different";
  const ttl = 3600;

  afterEach(() => {
    vi.useRealTimers(); // On s'assure de restaurer les vrais timers
  });

  it("signe et vérifie un jeton valide", () => {
    const token = signToken({ id: 42, role: "admin" }, secret, ttl);
    
    expect(typeof token).toBe("string");
    
    const payload = verifyToken(token, secret);
    expect(payload).toEqual({ id: 42, role: "admin" });
  });

  it("rejette un jeton expiré", () => {
    vi.useFakeTimers();
    
    const token = signToken({ id: 1, role: "user" }, secret, 60); // 60 secondes
    
    // On avance le temps de 61 secondes
    vi.advanceTimersByTime(61_000);
    
    expect(() => verifyToken(token, secret)).toThrow(HttpError);
  });

  it("rejette un jeton modifié d'un caractère", () => {
    const token = signToken({ id: 1, role: "user" }, secret, ttl);
    
    // On modifie le dernier caractère du jeton
    const tamperedToken = token.slice(0, -1) + (token.endsWith("a") ? "b" : "a");
    
    expect(() => verifyToken(tamperedToken, secret)).toThrow(HttpError);
  });

  it("rejette un jeton signé avec un autre secret", () => {
    const token = signToken({ id: 1, role: "user" }, wrongSecret, ttl);
    
    expect(() => verifyToken(token, secret)).toThrow(HttpError);
  });

  it("rejette un jeton avec algorithme none", () => {
    const now = Math.floor(Date.now() / 1000);
    const header = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
    const payload = Buffer.from(JSON.stringify({
      sub: "1",
      role: "user",
      iat: now,
      exp: now + ttl,
    })).toString("base64url");
    const token = `${header}.${payload}.`;

    let caught: unknown;
    try {
      verifyToken(token, secret);
    } catch (error: unknown) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(HttpError);
    expect(caught).toMatchObject({ status: 401, code: "TOKEN_INVALID" });
  });

  it("rejette des claims signés qui ne respectent pas le schéma", () => {
    const token = jwt.sign({ role: "moderator" }, secret, {
      algorithm: "HS256",
      subject: "1",
      expiresIn: ttl,
    });

    let caught: unknown;
    try {
      verifyToken(token, secret);
    } catch (error: unknown) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(HttpError);
    expect(caught).toMatchObject({ status: 401, code: "TOKEN_INVALID" });
  });
});
