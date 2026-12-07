import { Buffer } from "node:buffer";
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  HttpError,
  QueryError,
  Route,
  createKernel,
  errorBody,
  hashPassword,
  validateConfig,
  verifyPassword,
  verifyToken,
} from "@carnet/framework";
import type { Context, Executor, FrameworkConfig, HttpResponse, Kernel } from "@carnet/framework";
import { body, errors, rateLimit } from "@carnet/framework/middlewares";
import { authControllers } from "../src/controllers/auth.ts";
import { LoginSchema, RegisterSchema } from "../src/schemas/auth.ts";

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

const config = testConfig();

const context = <B>(requestBody: B): Context<{}, B> => ({
  method: "POST",
  path: "/v1/auth",
  headers: {},
  ip: "127.0.0.1",
  params: {},
  query: { get: () => undefined, getAll: () => [], has: () => false, int: (_key, fallback) => fallback, toObject: () => ({}) },
  body: requestBody,
  files: {},
  route: { name: undefined, version: 1, pattern: "/v1/auth" },
  allowedMethods: ["POST"],
  user: undefined,
  config,
  url: () => "",
  raw: { body: Readable.from([]) },
});

// Fausse table users : elle reproduit la contrainte UNIQUE sur le courriel. L'erreur est
// enveloppée comme le fait le vrai exécuteur : une QueryError dont la cause porte le code SQLSTATE.
const fakeUsers = () => {
  type Row = { id: number; email: string; password_hash: string; display_name: string; role: string };
  const rows: Row[] = [];
  const texts: string[] = [];
  const executor: Executor = {
    async query(text, values) {
      texts.push(text);
      if (text.startsWith('INSERT INTO "users"')) {
        const [email = "", passwordHash = "", displayName = "", role = ""] = values.map(String);
        if (rows.some((row) => row.email === email)) {
          const cause = Object.assign(new Error("duplicate key value violates unique constraint"), { code: "23505" });
          throw new QueryError("Erreur d'exécution SQL", { cause });
        }
        const row = { id: rows.length + 1, email, password_hash: passwordHash, display_name: displayName, role };
        rows.push(row);
        return { rows: [{ id: row.id, email, display_name: displayName, role }] };
      }
      const found = rows.find((row) => row.email === String(values[0]));
      return { rows: found === undefined ? [] : [{ id: found.id, role: found.role, password_hash: found.password_hash }] };
    },
  };
  return { rows, texts, executor };
};

const caught = async (run: () => unknown): Promise<unknown> => {
  try {
    await run();
  } catch (error) {
    return error;
  }
  return undefined;
};

const dataOf = (response: HttpResponse): unknown => (response.body.kind === "data" ? response.body.data : undefined);

const alice = { email: "Alice@Example.COM", password: "un-mot-de-passe-solide", displayName: "Alice" };

describe("USR-01 : inscription", () => {
  it("normalise le courriel, hache le mot de passe et renvoie un profil public", async () => {
    const { rows, texts, executor } = fakeUsers();
    const response = await authControllers(executor).register(context(alice));
    expect(response.status).toBe(201);
    expect(dataOf(response)).toEqual({ id: 1, email: "alice@example.com", displayName: "Alice", role: "user" });
    expect(texts[0]).toBe(
      'INSERT INTO "users" ("email", "password_hash", "display_name", "role") VALUES ($1, $2, $3, $4) RETURNING "id", "email", "display_name", "role"',
    );
    const stored = rows[0];
    expect(stored?.email).toBe("alice@example.com");
    expect(stored?.password_hash === alice.password).toBe(false);
    expect(await verifyPassword(alice.password, stored?.password_hash ?? "")).toBe(true);
    expect(JSON.stringify(response).includes("hash")).toBe(false);
  });

  it("deux inscriptions avec le même courriel en casse différente : la seconde reçoit 409 générique", async () => {
    const { rows, executor } = fakeUsers();
    const { register } = authControllers(executor);
    await register(context(alice));
    for (const email of ["alice@example.com", "ALICE@EXAMPLE.COM"]) {
      const error = await caught(() => register(context({ ...alice, email })));
      expect(error instanceof HttpError).toBe(true);
      if (!(error instanceof HttpError)) return;
      expect([error.status, error.code, error.message]).toEqual([409, "REGISTRATION_CONFLICT", "Inscription impossible avec ces informations"]);
      // Le message ne dit ni « déjà », ni « existe », ni le courriel.
      expect(/déjà|existe|utilisé|alice/i.test(JSON.stringify(errorBody(error.code, error.message, error.details)))).toBe(false);
    }
    expect(rows.length).toBe(1);
  });

  it("toute autre erreur de base est relancée telle quelle (500, pas 409)", async () => {
    const failure = new QueryError("Erreur d'exécution SQL", { cause: Object.assign(new Error("connexion perdue"), { code: "08006" }) });
    const executor: Executor = { query: async () => { throw failure; } };
    expect(await caught(() => authControllers(executor).register(context(alice)))).toBe(failure);
  });

  it("une erreur qui n'est pas une QueryError n'est jamais prise pour un doublon", async () => {
    const failure = new Error("boom");
    const executor: Executor = { query: async () => { throw failure; } };
    expect(await caught(() => authControllers(executor).register(context(alice)))).toBe(failure);
  });

  it("une insertion sans ligne retournée est une erreur serveur", async () => {
    const executor: Executor = { query: async () => ({ rows: [] }) };
    const error = await caught(() => authControllers(executor).register(context(alice)));
    expect(error instanceof Error ? error.message : "").toBe("INSERT sans ligne retournée");
  });
});

describe("USR-02 : connexion sans énumération de comptes", () => {
  const login = (executor: Executor, crypto?: Parameters<typeof authControllers>[1]) => authControllers(executor, crypto).login;

  it("renvoie un jeton signé { token, tokenType, expiresIn }", async () => {
    const { executor } = fakeUsers();
    await authControllers(executor).register(context(alice));
    const response = await login(executor)(context({ email: " ALICE@example.com ", password: alice.password }));
    expect(response.status).toBe(200);
    const data = dataOf(response);
    expect(data !== null && typeof data === "object" && "tokenType" in data && data.tokenType).toBe("Bearer");
    expect(data !== null && typeof data === "object" && "expiresIn" in data && data.expiresIn).toBe(3600);
    const token = data !== null && typeof data === "object" && "token" in data ? String(data.token) : "";
    expect(verifyToken(token, SECRET)).toEqual({ id: 1, role: "user" });
  });

  it("compte inexistant et mauvais mot de passe : même statut, même corps, octet pour octet", async () => {
    const { executor } = fakeUsers();
    await authControllers(executor).register(context(alice));
    const unknown = await caught(() => login(executor)(context({ email: "personne@example.com", password: "peu-importe-du-tout" })));
    const wrong = await caught(() => login(executor)(context({ email: "alice@example.com", password: "mauvais-mot-de-passe" })));
    expect(unknown instanceof HttpError && wrong instanceof HttpError).toBe(true);
    if (!(unknown instanceof HttpError) || !(wrong instanceof HttpError)) return;
    const render = (e: HttpError) => JSON.stringify({ status: e.status, headers: e.headers, body: errorBody(e.code, e.message, e.details) });
    expect(render(unknown)).toBe(render(wrong));
    expect(unknown.status).toBe(401);
    expect(unknown.code).toBe("INVALID_CREDENTIALS");
  });

  it("bcrypt.compare est exécuté aussi quand le compte n'existe pas, avec un hash factice du même coût", async () => {
    const { executor } = fakeUsers();
    const compared: string[] = [];
    let hashes = 0;
    const crypto = {
      hashPassword: async (plain: string, cost: number) => (hashes++, hashPassword(plain, cost)),
      verifyPassword: async (plain: string, hash: string) => (compared.push(hash), verifyPassword(plain, hash)),
    };
    const controller = login(executor, crypto);
    for (let attempt = 0; attempt < 3; attempt++) {
      await caught(() => controller(context({ email: "personne@example.com", password: "peu-importe-du-tout" })));
    }
    expect(compared.length).toBe(3);
    // Même coût que la configuration (04) : un autre coût trahirait l'absence du compte.
    expect(compared.every((hash) => hash.startsWith("$2a$04$"))).toBe(true);
    // Calculé une seule fois, puis réutilisé.
    expect(hashes).toBe(1);
    expect(new Set(compared).size).toBe(1);
  });

  it("un hash qui n'est pas du bcrypt (ancien format) est refusé en 401, sans erreur serveur", async () => {
    const executor: Executor = {
      query: async () => ({ rows: [{ id: 9, role: "user", password_hash: "scrypt$16384$8$1$sel$cle" }] }),
    };
    const error = await caught(() => login(executor)(context({ email: "seed@carnet.test", password: "peu-importe-du-tout" })));
    expect(error instanceof HttpError ? error.status : 0).toBe(401);
  });

  it("un mot de passe de plus de 72 octets est refusé comme un mauvais mot de passe", async () => {
    const { executor } = fakeUsers();
    await authControllers(executor).register(context(alice));
    const error = await caught(() => login(executor)(context({ email: "alice@example.com", password: "é".repeat(40) })));
    expect(error instanceof HttpError ? error.code : "").toBe("INVALID_CREDENTIALS");
  });
});

describe("avec le noyau : validation, erreurs et limite de débit", () => {
  let kernel: Kernel | undefined;

  beforeEach(() => Route.clear());
  afterEach(async () => {
    await kernel?.stop();
    kernel = undefined;
  });

  const boot = (executor: Executor, rateLimitMax = "100") => {
    const { register, login } = authControllers(executor);
    Route.post("/auth/register", register, { body: RegisterSchema });
    Route.post("/auth/login", login, { body: LoginSchema });
    kernel = createKernel({ config: testConfig(rateLimitMax), middleware: [errors(() => undefined), rateLimit(), body()] });
    return kernel;
  };

  const call = async (k: Kernel, url: string, payload: unknown, ip = "10.0.0.1") => {
    const response = await k.handle({
      method: "POST",
      url,
      headers: { "content-type": "application/json" },
      ip,
      body: Readable.from([Buffer.from(JSON.stringify(payload))]),
    });
    return { status: response.status, headers: response.headers, data: dataOf(response) };
  };

  it("inscription : 201, puis 409 générique au courriel en casse différente", async () => {
    const { executor } = fakeUsers();
    const k = boot(executor);
    expect((await call(k, "/v1/auth/register", alice)).status).toBe(201);
    const second = await call(k, "/v1/auth/register", { ...alice, email: "alice@example.com" });
    expect(second.status).toBe(409);
    expect(second.data).toEqual({ error: { code: "REGISTRATION_CONFLICT", message: "Inscription impossible avec ces informations", details: [] } });
  });

  it("corps invalide : 422 champ par champ, et la base n'est jamais appelée", async () => {
    const { texts, executor } = fakeUsers();
    const k = boot(executor);
    const res = await call(k, "/v1/auth/register", { email: "pas-un-courriel", password: "court", displayName: "" });
    expect(res.status).toBe(422);
    const paths = (res.data as { error: { details: { path: string }[] } }).error.details.map((d) => d.path);
    expect(paths).toEqual(["email", "password", "displayName"]);
    expect(texts.length).toBe(0);
  });

  it("limite de débit : la connexion est refusée en 429 après trop de tentatives, par adresse", async () => {
    const { executor } = fakeUsers();
    const k = boot(executor, "3");
    const attempt = (ip: string) => call(k, "/v1/auth/login", { email: "personne@example.com", password: "peu-importe" }, ip);
    expect([(await attempt("10.0.0.1")).status, (await attempt("10.0.0.1")).status, (await attempt("10.0.0.1")).status]).toEqual([401, 401, 401]);
    const blocked = await attempt("10.0.0.1");
    expect(blocked.status).toBe(429);
    expect(blocked.headers["Retry-After"] !== undefined).toBe(true);
    // Une autre adresse n'est pas touchée.
    expect((await attempt("10.0.0.2")).status).toBe(401);
  });
});