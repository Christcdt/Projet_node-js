import type { Schema } from "../validation/core.ts";
import { boolean, int, string } from "../validation/scalars.ts";
import type { FrameworkConfig } from "./types.ts";

export class ConfigError extends Error {
  readonly key: string;

  constructor(key: string, reason: string) {
    super(`Configuration invalide : ${key} : ${reason}`);
    this.name = "ConfigError";
    this.key = key;
  }
}

type Raw = Record<string, unknown>;

const ENVS = ["development", "production", "test"] as const;

const isRecord = (x: unknown): x is Raw => typeof x === "object" && x !== null && !Array.isArray(x);

const missing = (x: unknown): boolean => x === undefined || x === "";

const sectionOf = (raw: Raw, key: string): Raw => {
  const value = raw[key];
  return isRecord(value) ? value : {};
};

function read<T>(schema: Schema<T>, section: Raw, name: string, key: string, fallback?: T): T {
  const path = `${name}.${key}`;
  const value = section[key];
  if (missing(value)) {
    if (fallback === undefined) throw new ConfigError(path, "requis");
    return fallback;
  }
  const result = schema.run(value, path);
  if (!result.ok) throw new ConfigError(path, result.issues.map((i) => i.message).join(" ; "));
  return result.value;
}

const list = (value: unknown, path: string): string[] => {
  if (value === undefined) return [];
  if (typeof value !== "string") throw new ConfigError(path, "doit être une liste séparée par des virgules");
  return value.split(",").map((s) => s.trim()).filter((s) => s !== "");
};

const headers = (value: unknown): Record<string, string> => {
  if (!isRecord(value)) throw new ConfigError("securityHeaders", "doit être un objet");
  const out: Record<string, string> = {};
  for (const name of Object.keys(value)) out[name] = read(string(), value, "securityHeaders", name);
  return out;
};

const envOf = (value: unknown): FrameworkConfig["env"] => {
  const env = ENVS.find((e) => e === value);
  if (env === undefined) {
    throw new ConfigError("env", missing(value) ? "requis" : "doit être development, production ou test");
  }
  return env;
};

const deepFreeze = (value: unknown): void => {
  if (typeof value === "object" && value !== null) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
};

export function validateConfig(raw: unknown): FrameworkConfig {
  if (!isRecord(raw)) throw new ConfigError("(racine)", "doit être un objet");
  const server = sectionOf(raw, "server");
  const database = sectionOf(raw, "database");
  const auth = sectionOf(raw, "auth");
  const cors = sectionOf(raw, "cors");
  const uploads = sectionOf(raw, "uploads");
  const rateLimit = sectionOf(raw, "rateLimit");
  const body = sectionOf(raw, "body");
  const api = sectionOf(raw, "api");
  const positive = int({ coerce: true, min: 1 });

  const config: FrameworkConfig = {
    env: envOf(raw.env),
    server: {
      host: read(string(), server, "server", "host", "0.0.0.0"),
      port: read(int({ coerce: true, min: 1, max: 65535 }), server, "server", "port"),
      trustProxy: read(boolean({ coerce: true }), server, "server", "trustProxy", false),
    },
    database: { url: read(string(), database, "database", "url") },
    auth: {
      jwtSecret: read(string({ min: 32 }), auth, "auth", "jwtSecret"), // requis, sans défaut
      tokenTtlSeconds: read(int({ coerce: true, min: 60 }), auth, "auth", "tokenTtlSeconds"),
      bcryptCost: read(int({ coerce: true, min: 4, max: 15 }), auth, "auth", "bcryptCost"),
    },
    cors: {
      enabled: read(boolean({ coerce: true }), cors, "cors", "enabled"),
      origins: list(cors.origins, "cors.origins"),
    },
    uploads: {
      dir: read(string(), uploads, "uploads", "dir"),
      maxBytes: read(positive, uploads, "uploads", "maxBytes"),
      allowedTypes: list(uploads.allowedTypes, "uploads.allowedTypes"),
    },
    securityHeaders: headers(raw.securityHeaders),
    rateLimit: {
      max: read(positive, rateLimit, "rateLimit", "max"),
      windowMs: read(positive, rateLimit, "rateLimit", "windowMs"),
    },
    body: { maxBytes: read(positive, body, "body", "maxBytes") },
    api: { defaultVersion: read(positive, api, "api", "defaultVersion") },
  };
  deepFreeze(config);
  return config;
}

export const defineConfig = validateConfig;
