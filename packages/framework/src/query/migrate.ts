import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Executor } from "./connection.ts";

export type MigrationDatabase = Executor & Readonly<{
  transaction<T>(work: (tx: Executor) => Promise<T>): Promise<T>;
}>;

const runMigrationFile = async (tx: Executor, sql: string): Promise<void> => {
  await tx.query(sql, []);
};

export async function migrate(
  db: MigrationDatabase,
  directory: string,
): Promise<readonly string[]> {
  await db.query(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`,
    [],
  );

  const result = await db.query("SELECT name FROM schema_migrations", []);
  const appliedFiles = new Set<string>();
  for (const row of result.rows) {
    if (typeof row !== "object" || row === null || typeof (row as { name?: unknown }).name !== "string") {
      throw new Error("Réponse invalide de schema_migrations");
    }
    appliedFiles.add((row as { name: string }).name);
  }

  const files = (await readdir(directory, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && entry.name.endsWith(".sql"))
    .map((entry) => entry.name)
    .sort();
  const applied: string[] = [];

  for (const file of files) {
    if (appliedFiles.has(file)) continue;
    const sql = await readFile(join(directory, file), "utf8");
    await db.transaction(async (tx) => {
      await runMigrationFile(tx, sql);
      await tx.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
    });
    applied.push(file);
  }

  return applied;
}
