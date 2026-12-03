import { describe, expect, it } from "vitest";
import { ConfigError, defineConfig, validateConfig } from "../src/config/validate.ts";

const SECRET = "x".repeat(32);

const ok = {
  env: "test",
  server: { host: "127.0.0.1", port: "3000", trustProxy: "false" },
  database: { url: "postgres://localhost/carnet" },
  auth: { jwtSecret: SECRET, tokenTtlSeconds: "3600", bcryptCost: "12" },
  cors: { enabled: "true", origins: "http://a.test, http://b.test" },
  uploads: { dir: "uploads", maxBytes: "1000", allowedTypes: "image/png,image/jpeg" },
  securityHeaders: { "X-Frame-Options": "DENY" },
  rateLimit: { max: "100", windowMs: "60000" },
  body: { maxBytes: "1000" },
  api: { defaultVersion: "1" },
};

const run = (over: Record<string, unknown>) => validateConfig({ ...ok, ...over });

describe("validateConfig : succès", () => {
  it("convertit les chaînes et renvoie une config complète", () => {
    expect(validateConfig(ok)).toEqual({
      env: "test",
      server: { host: "127.0.0.1", port: 3000, trustProxy: false },
      database: { url: "postgres://localhost/carnet" },
      auth: { jwtSecret: SECRET, tokenTtlSeconds: 3600, bcryptCost: 12 },
      cors: { enabled: true, origins: ["http://a.test", "http://b.test"] },
      uploads: { dir: "uploads", maxBytes: 1000, allowedTypes: ["image/png", "image/jpeg"] },
      securityHeaders: { "X-Frame-Options": "DENY" },
      rateLimit: { max: 100, windowMs: 60000 },
      body: { maxBytes: 1000 },
      api: { defaultVersion: 1 },
    });
  });

  it("defineConfig valide comme validateConfig", () => {
    expect(defineConfig(ok).server.port).toBe(3000);
  });

  it("host absent : valeur par défaut ; listes absentes ou vides : []", () => {
    const config = run({
      server: { port: "3000" },
      cors: { enabled: "false" },
      uploads: { ...ok.uploads, allowedTypes: " , " },
    });
    expect(config.server.host).toBe("0.0.0.0");
    expect(config.cors).toEqual({ enabled: false, origins: [] });
    expect(config.uploads.allowedTypes).toEqual([]);
  });

  it("fige la config récursivement, tableaux compris", () => {
    const config = validateConfig(ok);
    expect(Object.isFrozen(config)).toBe(true);
    expect(Object.isFrozen(config.auth)).toBe(true);
    expect(Object.isFrozen(config.cors.origins)).toBe(true);
  });
});

describe("validateConfig : erreurs", () => {
  const cases: [string, Record<string, unknown>, string][] = [
    ["secret absent", { auth: { ...ok.auth, jwtSecret: undefined } }, "auth.jwtSecret : requis"],
    ["secret vide", { auth: { ...ok.auth, jwtSecret: "" } }, "auth.jwtSecret : requis"],
    ["secret trop court", { auth: { ...ok.auth, jwtSecret: "x".repeat(31) } }, "auth.jwtSecret : au moins 32 caractères"],
    ["secret de mauvais type", { auth: { ...ok.auth, jwtSecret: 12 } }, "auth.jwtSecret : doit être une chaîne"],
    ["port absent", { server: { host: "h" } }, "server.port : requis"],
    ["section absente", { server: undefined }, "server.port : requis"],
    ["port non numérique", { server: { port: "abc" } }, "server.port : doit être un entier"],
    ["port trop petit", { server: { port: "0" } }, "server.port : au moins 1"],
    ["port trop grand", { server: { port: "65536" } }, "server.port : au plus 65535"],
    ["host de mauvais type", { server: { ...ok.server, host: 12 } }, "server.host : doit être une chaîne"],
    ["coût bcrypt trop bas", { auth: { ...ok.auth, bcryptCost: "3" } }, "auth.bcryptCost : au moins 4"],
    ["coût bcrypt trop haut", { auth: { ...ok.auth, bcryptCost: "16" } }, "auth.bcryptCost : au plus 15"],
    ["durée du jeton trop courte", { auth: { ...ok.auth, tokenTtlSeconds: "59" } }, "auth.tokenTtlSeconds : au moins 60"],
    ["fenêtre nulle", { rateLimit: { ...ok.rateLimit, windowMs: "0" } }, "rateLimit.windowMs : au moins 1"],
    ["limite nulle", { rateLimit: { ...ok.rateLimit, max: "0" } }, "rateLimit.max : au moins 1"],
    ["url de base absente", { database: {} }, "database.url : requis"],
    ["cors.enabled invalide", { cors: { ...ok.cors, enabled: "peut-être" } }, "cors.enabled : doit être un booléen"],
    ["cors.origins invalide", { cors: { ...ok.cors, origins: 12 } }, "cors.origins : doit être une liste"],
    ["allowedTypes invalide", { uploads: { ...ok.uploads, allowedTypes: 12 } }, "uploads.allowedTypes : doit être une liste"],
    ["dossier d'envoi absent", { uploads: { ...ok.uploads, dir: undefined } }, "uploads.dir : requis"],
    ["taille d'envoi nulle", { uploads: { ...ok.uploads, maxBytes: "0" } }, "uploads.maxBytes : au moins 1"],
    ["taille de corps nulle", { body: { maxBytes: "0" } }, "body.maxBytes : au moins 1"],
    ["version par défaut nulle", { api: { defaultVersion: "0" } }, "api.defaultVersion : au moins 1"],
    ["env inconnu", { env: "staging" }, "env : doit être development, production ou test"],
    ["env absent", { env: undefined }, "env : requis"],
    ["en-têtes absents", { securityHeaders: undefined }, "securityHeaders : doit être un objet"],
    ["valeur d'en-tête de mauvais type", { securityHeaders: { "X-Frame-Options": 12 } }, "securityHeaders.X-Frame-Options : doit être une chaîne"],
    ["en-tête vide", { securityHeaders: { "X-Frame-Options": "" } }, "securityHeaders.X-Frame-Options : requis"],
  ];

  for (const [nom, over, message] of cases) {
    it(nom, () => {
      expect(() => run(over)).toThrow(ConfigError);
      expect(() => run(over)).toThrow(`Configuration invalide : ${message}`);
    });
  }

  it("refuse une racine qui n'est pas un objet", () => {
    expect(() => validateConfig(null)).toThrow("(racine) : doit être un objet");
    expect(() => validateConfig([])).toThrow("(racine) : doit être un objet");
  });

  it("ConfigError porte la clé fautive", () => {
    const error = new ConfigError("auth.jwtSecret", "requis");
    expect(error.key).toBe("auth.jwtSecret");
    expect(error.name).toBe("ConfigError");
  });
});

describe("validateConfig : chaque champ, absent et mauvais type", () => {
  const sections: Record<string, object> = {
    server: ok.server,
    database: ok.database,
    auth: ok.auth,
    cors: ok.cors,
    uploads: ok.uploads,
    rateLimit: ok.rateLimit,
    body: ok.body,
    api: ok.api,
  };

  const champs: [string, string, unknown][] = [
    ["server", "port", "abc"],
    ["database", "url", 12],
    ["auth", "jwtSecret", 12],
    ["auth", "tokenTtlSeconds", "abc"],
    ["auth", "bcryptCost", "abc"],
    ["cors", "enabled", "abc"],
    ["uploads", "dir", 12],
    ["uploads", "maxBytes", "abc"],
    ["rateLimit", "max", "abc"],
    ["rateLimit", "windowMs", "abc"],
    ["body", "maxBytes", "abc"],
    ["api", "defaultVersion", "abc"],
  ];

  for (const [section, key, mauvais] of champs) {
    const prefixe = `Configuration invalide : ${section}.${key} :`;
    const avec = (valeur: unknown) => run({ [section]: { ...sections[section], [key]: valeur } });

    it(`${section}.${key} absent`, () => {
      expect(() => avec(undefined)).toThrow(`${prefixe} requis`);
    });

    it(`${section}.${key} de mauvais type`, () => {
      expect(() => avec(mauvais)).toThrow(prefixe);
    });
  }
});
