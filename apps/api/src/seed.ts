import { randomBytes, scrypt } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { insertInto, postgres, select, table } from "@carnet/framework";
import type { Executor, TableDef } from "@carnet/framework";

const users = table("users", [
  "id", "email", "password_hash", "display_name", "role", "avatar_path", "created_at", "updated_at",
] as const);
const journeys = table("journeys", [
  "id", "author_id", "title", "summary", "cover_path", "visibility", "created_at", "updated_at", "search",
] as const);
const journeyTags = table("journey_tags", ["journey_id", "tag"] as const);
const steps = table("steps", [
  "id", "journey_id", "title", "description", "photo_path", "position", "happened_on",
] as const);
const comments = table("comments", [
  "id", "journey_id", "author_id", "content", "created_at", "deleted_at",
] as const);

const PASSWORD_HASH_BYTES = 64;
const PASSWORD_SALT_BYTES = 16;
const PASSWORD_SCRYPT_COST = 16_384;

type DemoAccount = Readonly<{
  email: string;
  displayName: string;
  role: "user" | "admin";
  password: string;
}>;

function requiredPassword(environment: NodeJS.ProcessEnv, name: string): string {
  const password = environment[name];
  if (password === undefined || password.length === 0) {
    throw new Error(`Variable d’environnement ${name} obligatoire pour le seed`);
  }
  return password;
}

async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(PASSWORD_SALT_BYTES);
  const key = await new Promise<Buffer>((resolveKey, reject) => {
    scrypt(password, salt, PASSWORD_HASH_BYTES, {
      N: PASSWORD_SCRYPT_COST,
      r: 8,
      p: 1,
    }, (error, derivedKey) => {
      if (error !== null) reject(error);
      else resolveKey(derivedKey);
    });
  }) as Buffer;
  return `scrypt$${PASSWORD_SCRYPT_COST}$8$1$${salt.toString("base64url")}$${key.toString("base64url")}`;
}

async function insertId<Name extends string, Cols extends readonly ["id", ...string[]]>(
  executor: Executor,
  target: TableDef<Name, Cols>,
  values: Readonly<Partial<Record<Cols[number], unknown>>>,
): Promise<number> {
  const result = await insertInto(target).values(values).returning("id").execute(executor);
  const row = result.rows[0];
  if (typeof row !== "object" || row === null) {
    throw new Error(`Impossible de lire l’identifiant inséré dans ${target.name}`);
  }
  const id = (row as { id?: unknown }).id;
  if (typeof id !== "number" || !Number.isSafeInteger(id)) {
    throw new Error(`Impossible de lire l’identifiant inséré dans ${target.name}`);
  }
  return id;
}

async function seedData(executor: Executor, environment: NodeJS.ProcessEnv): Promise<void> {
  const accounts: readonly DemoAccount[] = [
    {
      email: "admin@carnet.test",
      displayName: "Camille Admin",
      role: "admin",
      password: requiredPassword(environment, "SEED_ADMIN_PASSWORD"),
    },
    {
      email: "alice@carnet.test",
      displayName: "Alice Martin",
      role: "user",
      password: requiredPassword(environment, "SEED_USER_PASSWORD"),
    },
    {
      email: "noe@carnet.test",
      displayName: "Noé Bernard",
      role: "user",
      password: requiredPassword(environment, "SEED_SECOND_USER_PASSWORD"),
    },
  ];
  const passwordHashes = await Promise.all(accounts.map(({ password }) => hashPassword(password)));

  const existing = await select(users, ["id", "email"])
    .where("email", "in", accounts.map(({ email }) => email))
    .execute(executor);
  if (existing.rows.length === accounts.length) return;
  if (existing.rows.length > 0) {
    throw new Error("Le seed est déjà partiellement présent ; aucun enregistrement n’a été modifié");
  }

  const accountIds = new Map<string, number>();
  for (const [index, account] of accounts.entries()) {
    accountIds.set(account.email, await insertId(executor, users, {
      email: account.email,
      password_hash: passwordHashes[index],
      display_name: account.displayName,
      role: account.role,
    }));
  }

  const adminId = accountIds.get("admin@carnet.test");
  const aliceId = accountIds.get("alice@carnet.test");
  const noeId = accountIds.get("noe@carnet.test");
  if (adminId === undefined || aliceId === undefined || noeId === undefined) {
    throw new Error("Les comptes de démonstration sont incomplets");
  }

  const lisbonId = await insertId(executor, journeys, {
    author_id: aliceId,
    title: "Quelques jours à Lisbonne",
    summary: "Tramways, azulejos et petites adresses au bord du Tage.",
    visibility: "public",
  });
  const kyotoId = await insertId(executor, journeys, {
    author_id: aliceId,
    title: "Carnet privé de Kyoto",
    summary: "Notes personnelles de notre voyage au printemps.",
    visibility: "private",
  });
  const lyonId = await insertId(executor, journeys, {
    author_id: adminId,
    title: "Un week-end à Lyon",
    summary: "Balades entre les quais et les traboules.",
    visibility: "public",
  });

  await insertInto(journeyTags).values({ journey_id: lisbonId, tag: "ville" }).execute(executor);
  await insertInto(journeyTags).values({ journey_id: lisbonId, tag: "train" }).execute(executor);
  await insertInto(journeyTags).values({ journey_id: kyotoId, tag: "notes-personnelles" }).execute(executor);
  await insertInto(journeyTags).values({ journey_id: lyonId, tag: "week-end" }).execute(executor);

  const demoSteps = [
    { journey_id: lisbonId, title: "Arrivée dans l’Alfama", description: "Première balade dans les ruelles.", position: 1, happened_on: "2026-04-12" },
    { journey_id: lisbonId, title: "Le tram 28", description: "Un trajet tôt le matin avant la foule.", position: 2, happened_on: "2026-04-13" },
    { journey_id: kyotoId, title: "Le chemin des torii", description: "Départ avant l’aube pour marcher au calme.", position: 1, happened_on: "2026-04-18" },
    { journey_id: lyonId, title: "Promenade sur les quais", description: "Du Rhône jusqu’à la vieille ville.", position: 1, happened_on: "2026-05-02" },
    { journey_id: lyonId, title: "Les traboules", description: "Quelques passages ouverts au public.", position: 2, happened_on: "2026-05-03" },
  ] as const;
  for (const step of demoSteps) {
    await insertInto(steps).values({ ...step }).execute(executor);
  }

  await insertInto(comments).values({
    journey_id: lisbonId,
    author_id: noeId,
    content: "Merci pour l’itinéraire, je garde l’idée du tram tôt le matin !",
  }).execute(executor);
  await insertInto(comments).values({
    journey_id: lyonId,
    author_id: aliceId,
    content: "Les traboules sont superbes, surtout avec ce détour sur les quais.",
  }).execute(executor);
}

export async function seed(executor: Executor, environment: NodeJS.ProcessEnv = process.env): Promise<void> {
  await seedData(executor, environment);
}

async function runSeedCommand(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (databaseUrl === undefined || databaseUrl.length === 0) {
    throw new Error("Variable d’environnement DATABASE_URL obligatoire pour le seed");
  }
  for (const name of ["SEED_ADMIN_PASSWORD", "SEED_USER_PASSWORD", "SEED_SECOND_USER_PASSWORD"]) {
    requiredPassword(process.env, name);
  }

  const database = postgres();
  await database.connect(databaseUrl);
  try {
    await database.migrate(fileURLToPath(new URL("../migrations", import.meta.url)));
    await database.transaction((transaction) => seed(transaction, process.env));
  } finally {
    await database.close();
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await runSeedCommand();
}
