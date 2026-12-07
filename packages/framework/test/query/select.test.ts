import { describe, expect, test } from "vitest";
import * as queryIndex from "../../src/query/index.js"; // Force l'exécution de index.ts
import { table } from "../../src/query/table.js";
import { select } from "../../src/query/select.js";
import type { Executor } from "../../src/query/connection.js";

const journeys = table("journeys", ["id", "title", "visibility", "created_at", "search"] as const);

describe("QB-02 : SELECT Builder", () => {
  test("l'index exporte bien tous les modules", () => {
    expect(queryIndex.table).toBeDefined();
    expect(queryIndex.select).toBeDefined();
    expect(queryIndex.postgres).toBeDefined();
  });

  test("génère un SQL valide avec WHERE, ORDER BY, LIMIT, OFFSET", () => {
    const { text, values } = select(journeys, ["id", "title"])
      .where("visibility", "=", "public")
      .orderBy("created_at", "desc")
      .limit(20)
      .offset(40)
      .toSQL();

    expect(text).toBe(
      `SELECT "id", "title" FROM "journeys" WHERE "journeys"."visibility" = $1 ORDER BY "journeys"."created_at" DESC LIMIT $2 OFFSET $3`
    );
    expect(values).toEqual(["public", 20, 40]);
  });

  test("ajoute le verrou FOR UPDATE à la requête", () => {
    const { text } = select(journeys, ["id"])
      .where("id", "=", 7)
      .forUpdate()
      .toSQL();
    expect(text).toBe('SELECT "id" FROM "journeys" WHERE "journeys"."id" = $1 FOR UPDATE');
  });

  // ✅ AJOUT : couvre les arguments par défaut (dir = "asc")
  test("génère un SQL avec tri ascendant par défaut", () => {
    const { text } = select(journeys, ["id"])
      .orderBy("created_at")
      .toSQL();
    expect(text).toContain(`ORDER BY "journeys"."created_at" ASC`);
  });

  test("neutralise l'injection SQL via les paramètres", () => {
    const { text, values } = select(journeys, ["id"])
      .where("title", "=", "x'; DROP TABLE users; --")
      .toSQL();
      
    expect(text).not.toContain("DROP");
    expect(values).toEqual(["x'; DROP TABLE users; --"]);
  });

  test("rejette une colonne inconnue dans le SELECT", () => {
    expect(() => select(journeys, ["nope" as never])).toThrowError(/Colonne inconnue/);
  });

  test("rejette une colonne inconnue dans le WHERE", () => {
    expect(() => select(journeys, ["id"]).where("nope" as never, "=", 1)).toThrowError(/Colonne inconnue/);
  });

  test("rejette un tri invalide", () => {
    expect(() => select(journeys, ["id"]).orderBy("title; DROP" as never)).toThrowError(/Colonne inconnue/);
  });

  test("rejette une direction de tri invalide au runtime", () => {
    expect(() => select(journeys, ["id"]).orderBy("title", "desc; DROP TABLE users" as never))
      .toThrowError(/Direction de tri non autorisée/);
  });

  test("les opérations retournent des builders immuables", () => {
    const base = select(journeys, ["id"]);
    const filtered = base.where("visibility", "=", "public");
    const paged = filtered.limit(10);

    expect(base.toSQL()).toEqual({ text: `SELECT "id" FROM "journeys"`, values: [] });
    expect(filtered.toSQL()).toEqual({
      text: `SELECT "id" FROM "journeys" WHERE "journeys"."visibility" = $1`,
      values: ["public"],
    });
    expect(paged.toSQL()).toEqual({
      text: `SELECT "id" FROM "journeys" WHERE "journeys"."visibility" = $1 LIMIT $2`,
      values: ["public", 10],
    });
  });

  test("rejette un opérateur non autorisé", () => {
    expect(() => select(journeys, ["id"]).where("id", "DROP" as never, 1)).toThrowError(/Opérateur non autorisé/);
  });

  test("gère les opérateurs spéciaux (IN, is null, matches)", () => {
    const { text, values } = select(journeys, ["id"])
      .where("id", "in", [1, 2])
      .where("title", "is not null")
      .where("search", "matches", "voyage")
      .toSQL();

    expect(text).toContain(`"journeys"."id" IN ($1, $2)`);
    expect(text).toContain(`"journeys"."title" IS NOT NULL`);
    expect(text).toContain(`"journeys"."search" @@ plainto_tsquery('french', $3)`);
    expect(values).toEqual([1, 2, "voyage"]);
  });

  test("rejette un IN vide", () => {
    expect(() => 
      select(journeys, ["id"]).where("id", "in", []).toSQL()
    ).toThrowError(/IN attend un tableau non vide/);
  });

  test("rejette un IN qui n'est pas un tableau", () => {
    expect(() => 
      select(journeys, ["id"]).where("id", "in", "pas-un-tableau").toSQL()
    ).toThrowError(/IN attend un tableau non vide/);
  });

  test("rejette un limit invalide", () => {
    expect(() => select(journeys, ["id"]).limit(-1)).toThrowError(/limit invalide/);
    expect(() => select(journeys, ["id"]).limit(1.5)).toThrowError(/limit invalide/);
  });

  test("rejette un offset invalide", () => {
    expect(() => select(journeys, ["id"]).offset(-1)).toThrowError(/offset invalide/);
    expect(() => select(journeys, ["id"]).offset(1.5)).toThrowError(/offset invalide/);
  });
});

describe("QB-01 : Executor factice", () => {
  test("le builder exécute la requête via un faux exécuteur injecté", async () => {
    const calls: { text: string; values: readonly unknown[] }[] = [];
    const fakeExecutor: Executor = {
      async query(text, values) {
        calls.push({ text, values });
        return { rows: [] };
      }
    };

    await select(journeys, ["id"])
      .where("id", "=", 1)
      .execute(fakeExecutor);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.text).toBe(`SELECT "id" FROM "journeys" WHERE "journeys"."id" = $1`);
    expect(calls[0]?.values).toEqual([1]);
  });
});
