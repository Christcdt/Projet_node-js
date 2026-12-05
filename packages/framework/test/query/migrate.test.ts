import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { migrate } from "../../src/query/migrate.ts";
import type { MigrationDatabase } from "../../src/query/migrate.ts";

it("applique les migrations SQL dans l’ordre et ignore celles déjà enregistrées", async () => {
  const root = await mkdtemp(join(tmpdir(), "carnet-migrations-"));
  const directory = join(root, "migrations");
  await mkdir(directory);
  await writeFile(join(directory, "0002-second.sql"), "SELECT 'second'");
  await writeFile(join(directory, "0001-first.sql"), "SELECT 'first'");
  await writeFile(join(directory, "ignore.txt"), "not sql");
  await mkdir(join(directory, "nested.sql"));

  const statements: string[] = [];
  const applied = new Set<string>();
  const db: MigrationDatabase = {
    async query(text, values) {
      statements.push(text);
      if (text === "SELECT name FROM schema_migrations") {
        return { rows: [...applied].map((name) => ({ name })) };
      }
      if (text === "INSERT INTO schema_migrations (name) VALUES ($1)") {
        applied.add(String(values[0]));
      }
      return { rows: [] };
    },
    async transaction(work) {
      statements.push("BEGIN");
      try {
        const result = await work({
          query: async (text, values) => {
            statements.push(text);
            if (text === "INSERT INTO schema_migrations (name) VALUES ($1)") {
              applied.add(String(values[0]));
            }
            return { rows: [] };
          },
        });
        statements.push("COMMIT");
        return result;
      } catch (error) {
        statements.push("ROLLBACK");
        throw error;
      }
    },
  };

  try {
    expect(await migrate(db, directory)).toEqual(["0001-first.sql", "0002-second.sql"]);
    expect(statements).toEqual([
      expect.stringContaining("CREATE TABLE IF NOT EXISTS schema_migrations"),
      "SELECT name FROM schema_migrations",
      "BEGIN",
      "SELECT 'first'",
      "INSERT INTO schema_migrations (name) VALUES ($1)",
      "COMMIT",
      "BEGIN",
      "SELECT 'second'",
      "INSERT INTO schema_migrations (name) VALUES ($1)",
      "COMMIT",
    ]);
    expect(await migrate(db, directory)).toEqual([]);
    expect(statements.filter((statement) => statement === "BEGIN")).toHaveLength(2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it("refuse les lignes invalides dans schema_migrations", async () => {
  const db: MigrationDatabase = {
    async query(text) {
      return text === "SELECT name FROM schema_migrations"
        ? { rows: [{ name: 7 }] }
        : { rows: [] };
    },
    async transaction(work) {
      return work({ query: async () => ({ rows: [] }) });
    },
  };

  await expect(migrate(db, "/unused")).rejects.toThrow("Réponse invalide de schema_migrations");
});
