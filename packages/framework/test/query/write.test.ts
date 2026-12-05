import { describe, expect, it } from "vitest";
import type { Executor } from "../../src/query/connection.ts";
import { QueryError, table } from "../../src/query/table.ts";
import { deleteFrom, increment, insertInto, update } from "../../src/query/write.ts";

const journeys = table("journeys", [
  "id", "author_id", "title", "summary", "visibility", "created_at", "updated_at",
] as const);
const steps = table("steps", ["id", "journey_id", "position", "title"] as const);

// Faux exécuteur : il enregistre le texte et les valeurs reçus.
const fakeExecutor = () => {
  const calls: { text: string; values: readonly unknown[] }[] = [];
  const executor: Executor = {
    query: async (text, values) => {
      calls.push({ text, values });
      return { rows: [{ id: 1 }] };
    },
  };
  return { calls, executor };
};

const caught = async (run: () => unknown): Promise<unknown> => {
  try {
    await run();
  } catch (error) {
    return error;
  }
  return undefined;
};

describe("insertInto", () => {
  it("produit INSERT ... VALUES ... RETURNING avec des paramètres numérotés", () => {
    const q = insertInto(journeys)
      .values({ author_id: 7, title: "Lisbonne", visibility: "public" })
      .returning("id", "created_at");
    expect(q.toSQL()).toEqual({
      text: 'INSERT INTO "journeys" ("author_id", "title", "visibility") VALUES ($1, $2, $3) RETURNING "id", "created_at"',
      values: [7, "Lisbonne", "public"],
    });
  });

  it("fonctionne sans RETURNING et ignore les valeurs undefined", () => {
    const q = insertInto(journeys).values({ title: "Porto", summary: undefined });
    expect(q.toSQL()).toEqual({ text: 'INSERT INTO "journeys" ("title") VALUES ($1)', values: ["Porto"] });
  });

  it("lie une valeur dangereuse comme un paramètre", () => {
    const q = insertInto(journeys).values({ title: "x'; DROP TABLE users; --" });
    expect(q.toSQL().values).toEqual(["x'; DROP TABLE users; --"]);
    expect(q.toSQL().text.includes("DROP")).toBe(false);
  });

  it("refuse une colonne inconnue dans values", () => {
    expect(() => insertInto(journeys).values({ nope: 1 } as never)).toThrow(QueryError);
    expect(() => insertInto(journeys).values({ "title; DROP": 1 } as never)).toThrow("Colonne inconnue");
  });

  it("refuse un INSERT sans values, sans valeur ou avec une expression", () => {
    expect(() => insertInto(journeys).toSQL()).toThrow("INSERT sans values refusé");
    expect(() => insertInto(journeys).values({}).toSQL()).toThrow("INSERT sans valeur refusé");
    expect(() => insertInto(journeys).values({ title: increment("id", 1) })).toThrow("expression");
  });

  it("vérifie returning", () => {
    expect(() => insertInto(journeys).returning("nope" as never)).toThrow("Colonne inconnue");
    expect(() => insertInto(journeys).returning()).toThrow("au moins une colonne");
  });

  it("est immuable : chaque appel renvoie un nouveau builder", () => {
    const base = insertInto(journeys);
    base.values({ title: "a" });
    expect(() => base.toSQL()).toThrow("INSERT sans values refusé");
  });

  it("execute envoie le texte et les valeurs à l'exécuteur", async () => {
    const { calls, executor } = fakeExecutor();
    const result = await insertInto(journeys).values({ title: "a" }).returning("id").execute(executor);
    expect(result).toEqual({ rows: [{ id: 1 }] });
    expect(calls).toEqual([{ text: 'INSERT INTO "journeys" ("title") VALUES ($1) RETURNING "id"', values: ["a"] }]);
  });
});

describe("update", () => {
  it("produit une mise à jour relative sans SQL brut", () => {
    const q = update(steps)
      .set({ position: increment("position", 1) })
      .where("journey_id", "=", 5)
      .where("position", ">=", 2);
    expect(q.toSQL()).toEqual({
      text: 'UPDATE "steps" SET "position" = "position" + $1 WHERE "steps"."journey_id" = $2 AND "steps"."position" >= $3',
      values: [1, 5, 2],
    });
  });

  it("mélange valeurs simples et expressions, avec RETURNING", () => {
    const q = update(steps)
      .set({ title: "Nouveau", position: increment("position", -1) })
      .where("id", "=", 9)
      .returning("id", "position");
    expect(q.toSQL()).toEqual({
      text: 'UPDATE "steps" SET "title" = $1, "position" = "position" + $2 WHERE "steps"."id" = $3 RETURNING "id", "position"',
      values: ["Nouveau", -1, 9],
    });
  });

  it("accepte in et is null dans le WHERE", () => {
    const q = update(journeys).set({ visibility: "private" }).where("id", "in", [1, 2]).where("summary", "is null");
    expect(q.toSQL()).toEqual({
      text: 'UPDATE "journeys" SET "visibility" = $1 WHERE "journeys"."id" IN ($2, $3) AND "journeys"."summary" IS NULL',
      values: ["private", 1, 2],
    });
  });

  it("refuse UPDATE sans WHERE, y compris à l'exécution", async () => {
    const q = update(steps).set({ title: "x" });
    expect(() => q.toSQL()).toThrow("UPDATE sans WHERE refusé");
    const { calls, executor } = fakeExecutor();
    const error = await caught(() => q.execute(executor));
    expect(error instanceof QueryError).toBe(true);
    expect(calls.length).toBe(0);
  });

  it("refuse UPDATE sans set", () => {
    expect(() => update(steps).where("id", "=", 1).toSQL()).toThrow("UPDATE sans set refusé");
  });

  it("vérifie les clés de set, la colonne de increment et son montant", () => {
    expect(() => update(steps).set({ nope: 1 } as never)).toThrow("Colonne inconnue");
    expect(() => update(steps).set({ position: increment("nope", 1) })).toThrow("Colonne inconnue « nope »");
    expect(() => increment("position", Number.NaN)).toThrow("nombre fini");
    expect(() => increment("position", Number.POSITIVE_INFINITY)).toThrow(QueryError);
  });

  it("vérifie le WHERE : colonne inconnue et opérateur hors liste", () => {
    expect(() => update(steps).where("nope" as never, "=", 1)).toThrow("Colonne inconnue");
    expect(() => update(steps).where("id", "; DROP" as never, 1)).toThrow("Opérateur non autorisé");
  });

  it("fige un tableau passé à in", () => {
    const ids = [1, 2];
    const q = update(steps).set({ title: "x" }).where("id", "in", ids);
    ids.push(3);
    expect(q.toSQL().values).toEqual(["x", 1, 2]);
  });
});

describe("deleteFrom", () => {
  it("produit DELETE ... WHERE ... RETURNING", () => {
    const q = deleteFrom(steps).where("journey_id", "=", 5).returning("id");
    expect(q.toSQL()).toEqual({
      text: 'DELETE FROM "steps" WHERE "steps"."journey_id" = $1 RETURNING "id"',
      values: [5],
    });
  });

  it("refuse DELETE sans WHERE, y compris à l'exécution", async () => {
    expect(() => deleteFrom(steps).toSQL()).toThrow("DELETE sans WHERE refusé");
    const { calls, executor } = fakeExecutor();
    const error = await caught(() => deleteFrom(steps).execute(executor));
    expect(error instanceof QueryError).toBe(true);
    expect(calls.length).toBe(0);
  });

  it("execute envoie la requête à l'exécuteur", async () => {
    const { calls, executor } = fakeExecutor();
    await deleteFrom(steps).where("id", "=", 3).execute(executor);
    expect(calls).toEqual([{ text: 'DELETE FROM "steps" WHERE "steps"."id" = $1', values: [3] }]);
  });

  it("vérifie le WHERE et returning", () => {
    expect(() => deleteFrom(steps).where("nope" as never, "=", 1)).toThrow("Colonne inconnue");
    expect(() => deleteFrom(steps).returning("nope" as never)).toThrow("Colonne inconnue");
  });
});