import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { postgres } from "../../src/query/connection.js";
import { select } from "../../src/query/select.js";
import { table } from "../../src/query/table.js";
import type { Executor } from "../../src/query/connection.js";
import type { TableDef } from "../../src/query/table.js";

/*
Run against a disposable PostgreSQL instance, for example:
  docker run --rm --name carnet-qb-test -e POSTGRES_PASSWORD=postgres \
    -e POSTGRES_DB=carnet_qb_test -p 55432:5432 postgres:16-alpine
  QB_TEST_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:55432/carnet_qb_test \
    npx vitest run packages/framework/test/query/integration.test.ts
*/
const databaseUrl = process.env.QB_TEST_DATABASE_URL;
const integrationTest = databaseUrl ? test : test.skip;

const withJourneyTable = async (
  run: (executor: Executor, journeys: TableDef<string, readonly ["id", "title"]>) => Promise<void>,
): Promise<void> => {
  if (!databaseUrl) throw new Error("QB_TEST_DATABASE_URL doit pointer vers PostgreSQL jetable");

  const db = postgres();
  await db.connect(databaseUrl);
  const executor = db.executor();
  const name = `qb_test_${randomUUID().replaceAll("-", "")}`;

  try {
    await executor.query(`CREATE TABLE "${name}" ("id" integer PRIMARY KEY, "title" text NOT NULL)`, []);
    await executor.query(
      `INSERT INTO "${name}" ("id", "title") VALUES ($1, $2), ($3, $4), ($5, $6)`,
      [1, "Dune", 2, "Sunset", 3, "Moon"],
    );
    await run(executor, table(name, ["id", "title"] as const));
  } finally {
    try {
      await executor.query(`DROP TABLE IF EXISTS "${name}"`, []);
    } finally {
      await db.close();
    }
  }
};

integrationTest("exécute les valeurs utilisateur comme paramètres", async () => {
  const injection = "Dune' OR 1=1 --";
  await withJourneyTable(async (executor, journeys) => {
    const result = await select(journeys, ["id", "title"])
      .where("title", "=", injection)
      .execute(executor);

    expect(result.rows).toEqual([]);
  });
});

integrationTest("exécute IN, ORDER BY et la pagination", async () => {
  await withJourneyTable(async (executor, journeys) => {
    const result = await select(journeys, ["id", "title"])
      .where("id", "in", [1, 2, 3])
      .orderBy("id", "desc")
      .limit(1)
      .offset(1)
      .execute(executor);

    expect(result.rows).toEqual([{ id: 2, title: "Sunset" }]);
  });
});
