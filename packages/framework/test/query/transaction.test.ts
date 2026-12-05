import { describe, expect, it } from "vitest";
import { QueryError, table } from "../../src/query/table.ts";
import { transaction } from "../../src/query/transaction.ts";
import type { TxClient, TxPool } from "../../src/query/transaction.ts";
import { insertInto } from "../../src/query/write.ts";
import { object } from "../../src/validation/composites.ts";
import { int } from "../../src/validation/scalars.ts";

const journeys = table("journeys", ["id", "title"] as const);

// Faux pool : il enregistre dans l'ordre chaque requête et chaque release.
const fakePool = (fail: readonly string[] = []) => {
  const log: string[] = [];
  const client: TxClient = {
    query: async (text) => {
      log.push(text);
      if (fail.includes(text.split(" ")[0] ?? text)) throw new Error(`échec de ${text}`);
      return { rows: [{ id: 1 }] };
    },
    release: (destroy) => {
      log.push(destroy === true ? "release(destroy)" : "release");
    },
  };
  const pool: TxPool = { connect: async () => client };
  return { log, pool };
};

const caught = async (run: () => unknown): Promise<unknown> => {
  try {
    await run();
  } catch (error) {
    return error;
  }
  return undefined;
};

describe("transaction", () => {
  it("succès : BEGIN, travail, COMMIT, puis release, et renvoie le résultat", async () => {
    const { log, pool } = fakePool();
    const result = await transaction(pool, async (tx) => {
      await tx.query("SELECT 1", []);
      return "fini";
    });
    expect(result).toBe("fini");
    expect(log).toEqual(["BEGIN", "SELECT 1", "COMMIT", "release"]);
  });

  it("exception du travail : ROLLBACK, release, et l'erreur d'origine est relancée", async () => {
    const { log, pool } = fakePool();
    const boom = new Error("boom");
    const error = await caught(() =>
      transaction(pool, async (tx) => {
        await tx.query("INSERT", []);
        throw boom;
      }),
    );
    expect(error).toBe(boom);
    expect(log).toEqual(["BEGIN", "INSERT", "ROLLBACK", "release"]);
  });

  it("requête SQL en échec dans le travail : QueryError, ROLLBACK et release", async () => {
    const { log, pool } = fakePool(["UPDATE"]);
    const error = await caught(() => transaction(pool, (tx) => tx.query("UPDATE x", [])));
    expect(error instanceof QueryError).toBe(true);
    expect(log).toEqual(["BEGIN", "UPDATE x", "ROLLBACK", "release"]);
  });

  it("COMMIT en échec : QueryError, ROLLBACK et release", async () => {
    const { log, pool } = fakePool(["COMMIT"]);
    const error = await caught(() => transaction(pool, async () => 1));
    expect(error instanceof QueryError).toBe(true);
    expect(log).toEqual(["BEGIN", "COMMIT", "ROLLBACK", "release"]);
  });

  it("BEGIN en échec : ROLLBACK tenté, travail jamais appelé, release", async () => {
    const { log, pool } = fakePool(["BEGIN"]);
    let called = false;
    const error = await caught(() =>
      transaction(pool, async () => {
        called = true;
      }),
    );
    expect(error instanceof QueryError).toBe(true);
    expect(called).toBe(false);
    expect(log).toEqual(["BEGIN", "ROLLBACK", "release"]);
  });

  it("ROLLBACK en échec : l'erreur d'origine est gardée et la connexion détruite", async () => {
    const { log, pool } = fakePool(["ROLLBACK"]);
    const boom = new Error("boom");
    const error = await caught(() =>
      transaction(pool, async () => {
        throw boom;
      }),
    );
    expect(error).toBe(boom);
    expect(log).toEqual(["BEGIN", "ROLLBACK", "release(destroy)"]);
  });

  it("connexion impossible : l'erreur remonte, rien à relâcher", async () => {
    const pool: TxPool = {
      connect: async () => {
        throw new Error("pool épuisé");
      },
    };
    const error = await caught(() => transaction(pool, async () => 1));
    expect(error instanceof Error ? error.message : "").toBe("pool épuisé");
  });

  it("tx offre la même API : les builders s'exécutent entre BEGIN et COMMIT", async () => {
    const { log, pool } = fakePool();
    await transaction(pool, (tx) => insertInto(journeys).values({ title: "a" }).returning("id").execute(tx));
    expect(log).toEqual(["BEGIN", 'INSERT INTO "journeys" ("title") VALUES ($1) RETURNING "id"', "COMMIT", "release"]);
  });

  it("tx expose les mêmes builders liés que db avec execute(schéma)", async () => {
    const { log, pool } = fakePool();
    const rows = await transaction(pool, (tx) =>
      tx.from(journeys).select("id").execute(object({ id: int() })),
    );

    expect(rows).toEqual([{ id: 1 }]);
    expect(log).toEqual(["BEGIN", 'SELECT "id" FROM "journeys"', "COMMIT", "release"]);
  });
});
