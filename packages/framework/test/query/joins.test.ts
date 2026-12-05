import { describe, expect, it } from "vitest";
import type { Executor } from "../../src/query/connection.ts";
import { select } from "../../src/query/select.ts";
import { QueryError, table } from "../../src/query/table.ts";

const journeys = table("journeys", ["id", "author_id", "title", "visibility", "created_at"] as const);
const steps = table("steps", ["id", "journey_id", "position", "title"] as const);
const comments = table("comments", ["id", "journey_id", "body"] as const);
const users = table("users", ["id", "name"] as const);

describe("select sans jointure (comportement inchangé)", () => {
  it("garde les colonnes non qualifiées dans la liste du SELECT", () => {
    const q = select(journeys, ["id", "title"])
      .where("visibility", "=", "public")
      .orderBy("created_at", "desc")
      .limit(20)
      .offset(40);
    expect(q.toSQL()).toEqual({
      text: 'SELECT "id", "title" FROM "journeys" WHERE "journeys"."visibility" = $1 ORDER BY "journeys"."created_at" DESC LIMIT $2 OFFSET $3',
      values: ["public", 20, 40],
    });
  });
});

describe("jointures et agrégats", () => {
  it("liste des carnets avec leur nombre d'étapes", () => {
    const q = select(journeys, [])
      .leftJoin(steps, "journeys.id", "steps.journey_id")
      .select("journeys.id", "journeys.title", "journeys.created_at")
      .countDistinct("steps.id", "step_count")
      .where("journeys.visibility", "=", "public")
      .groupBy("journeys.id")
      .orderBy("step_count", "desc")
      .limit(20)
      .withTotal();
    expect(q.toSQL()).toEqual({
      text:
        'SELECT "journeys"."id", "journeys"."title", "journeys"."created_at", ' +
        'COUNT(DISTINCT "steps"."id") AS "step_count", COUNT(*) OVER() AS "total" ' +
        'FROM "journeys" LEFT JOIN "steps" ON "journeys"."id" = "steps"."journey_id" ' +
        'WHERE "journeys"."visibility" = $1 GROUP BY "journeys"."id" ORDER BY "step_count" DESC LIMIT $2',
      values: ["public", 20],
    });
  });

  it("deux jointures avec agrégats : COUNT(DISTINCT) évite de multiplier les lignes", () => {
    const q = select(journeys, ["id", "title"])
      .leftJoin(steps, "journeys.id", "steps.journey_id")
      .leftJoin(comments, "journeys.id", "comments.journey_id")
      .countDistinct("steps.id", "step_count")
      .countDistinct("comments.id", "comment_count")
      .max("steps.position", "last_position")
      .groupBy("journeys.id")
      .orderBy("comment_count", "desc")
      .orderBy("title");
    expect(q.toSQL()).toEqual({
      text:
        'SELECT "journeys"."id", "journeys"."title", ' +
        'COUNT(DISTINCT "steps"."id") AS "step_count", COUNT(DISTINCT "comments"."id") AS "comment_count", ' +
        'MAX("steps"."position") AS "last_position" ' +
        'FROM "journeys" LEFT JOIN "steps" ON "journeys"."id" = "steps"."journey_id" ' +
        'LEFT JOIN "comments" ON "journeys"."id" = "comments"."journey_id" ' +
        'GROUP BY "journeys"."id" ORDER BY "comment_count" DESC, "journeys"."title" ASC',
      values: [],
    });
  });

  it("innerJoin, count, arrayAgg et alias de colonne", () => {
    const q = select(journeys, [])
      .innerJoin(users, "journeys.author_id", "users.id")
      .selectAs("journeys.id", "journey_id")
      .selectAs("users.id", "author_id")
      .arrayAgg("users.name", "names")
      .count("*", "n")
      .groupBy("journeys.id", "users.id");
    expect(q.toSQL()).toEqual({
      text:
        'SELECT "journeys"."id" AS "journey_id", "users"."id" AS "author_id", ' +
        'ARRAY_AGG("users"."name") AS "names", COUNT(*) AS "n" ' +
        'FROM "journeys" INNER JOIN "users" ON "journeys"."author_id" = "users"."id" ' +
        'GROUP BY "journeys"."id", "users"."id"',
      values: [],
    });
  });

  it("qualifie les colonnes de départ dès qu'il y a une jointure", () => {
    const q = select(journeys, ["id"]).leftJoin(steps, "journeys.id", "steps.journey_id");
    expect(q.toSQL().text).toBe(
      'SELECT "journeys"."id" FROM "journeys" LEFT JOIN "steps" ON "journeys"."id" = "steps"."journey_id"',
    );
  });

  it("recherche plein texte avec matches", () => {
    const q = select(journeys, ["id"]).where("title", "matches", "dune");
    expect(q.toSQL()).toEqual({
      text: `SELECT "id" FROM "journeys" WHERE "journeys"."title" @@ plainto_tsquery('french', $1)`,
      values: ["dune"],
    });
  });

  it("withTotal seul, avec pagination", () => {
    const q = select(journeys, ["id"]).limit(10).offset(20).withTotal();
    expect(q.toSQL()).toEqual({
      text: 'SELECT "id", COUNT(*) OVER() AS "total" FROM "journeys" LIMIT $1 OFFSET $2',
      values: [10, 20],
    });
  });

  it("execute envoie le texte et les valeurs à l'exécuteur", async () => {
    const calls: { text: string; values: readonly unknown[] }[] = [];
    const executor: Executor = { query: async (text, values) => (calls.push({ text, values }), { rows: [] }) };
    await select(journeys, ["id"]).where("id", "=", 4).execute(executor);
    expect(calls).toEqual([{ text: 'SELECT "id" FROM "journeys" WHERE "journeys"."id" = $1', values: [4] }]);
  });

  it("est immuable", () => {
    const base = select(journeys, ["id"]);
    base.leftJoin(steps, "journeys.id", "steps.journey_id").count("*", "n");
    expect(base.toSQL().text).toBe('SELECT "id" FROM "journeys"');
  });
});

describe("refus", () => {
  const base = select(journeys, ["id"]);

  it("colonne inconnue dès la création", () => {
    expect(() => select(journeys, ["nope" as never])).toThrow("Colonne inconnue « nope » sur journeys");
  });

  it("table ou colonne inconnue dans une colonne qualifiée", () => {
    expect(() => base.where("nope.id" as never, "=", 1)).toThrow("Table inconnue « nope »");
    const joined = base.leftJoin(steps, "journeys.id", "steps.journey_id");
    expect(() => joined.select("steps.nope" as never)).toThrow("Colonne inconnue « nope » sur steps");
    expect(() => base.select("steps.id" as never)).toThrow("Table inconnue « steps »");
  });

  it("jointure incohérente", () => {
    expect(() => base.leftJoin(steps, "journeys.id", "steps.nope" as never)).toThrow("Colonne inconnue");
    expect(() => base.leftJoin(steps, "journeys.nope" as never, "steps.journey_id")).toThrow("Colonne inconnue");
    expect(() => base.leftJoin(steps, "journeys.id", "journeys.id" as never)).toThrow("doit appartenir à steps");
    expect(() => base.leftJoin(steps, "id", "id" as never)).toThrow("doit appartenir à steps");
    expect(() => base.leftJoin(steps, "journeys.id", "steps.journey_id").innerJoin(steps, "journeys.id", "steps.journey_id")).toThrow(
      "déjà présente",
    );
  });

  it("alias invalide, dupliqué ou réservé", () => {
    expect(() => base.count("*", "x; DROP")).toThrow("Alias invalide");
    expect(() => base.count("*", "n").count("*", "n")).toThrow("Alias déjà utilisé");
    expect(() => base.count("*", "total").withTotal()).toThrow("Alias déjà utilisé « total »");
    expect(() => base.withTotal().count("*", "total")).toThrow("Alias déjà utilisé « total »");
    expect(() => base.selectAs("title", "id").selectAs("title", "id")).toThrow("Alias déjà utilisé");
  });

  it("limit, offset et opérateur invalides", () => {
    expect(() => base.limit(-1)).toThrow("limit invalide");
    expect(() => base.offset(1.5)).toThrow("offset invalide");
    expect(() => base.where("id", "; DROP" as never, 1)).toThrow("Opérateur non autorisé");
    expect(() => base.where("id", "in", []).toSQL()).toThrow("IN attend un tableau non vide");
  });

  it("« * » seulement pour count", () => {
    expect(() => base.max("*" as never, "m")).toThrow(QueryError);
  });

  it("orderBy accepte une colonne ou un alias connu, jamais autre chose", () => {
    expect(() => base.orderBy("step_count" as never)).toThrow("Colonne inconnue « step_count »");
    expect(() => base.orderBy("title; DROP" as never)).toThrow("Colonne inconnue");
    expect(() => base.orderBy("id", "sideways" as never)).toThrow("Direction de tri");
  });

  it("colonnes et agrégats sans GROUP BY, ou requête sans colonne", () => {
    expect(() => base.count("*", "n").toSQL()).toThrow("sans GROUP BY");
    expect(() => select(journeys, []).toSQL()).toThrow("SELECT sans colonne");
    expect(select(journeys, []).count("*", "n").toSQL().text).toBe('SELECT COUNT(*) AS "n" FROM "journeys"');
  });

  it("vérifie le typage des colonnes jointes et des alias (npm run typecheck)", () => {
    const typeErrors = () => {
      // @ts-expect-error la table steps n'est pas encore jointe
      base.select("steps.id");
      // @ts-expect-error colonne inexistante sur steps
      base.leftJoin(steps, "journeys.id", "steps.nope");
      // @ts-expect-error alias jamais déclaré
      base.orderBy("step_count");
    };
    expect(typeof typeErrors).toBe("function");
    expect(base.leftJoin(steps, "journeys.id", "steps.journey_id").select("steps.id").toSQL().text.includes("JOIN")).toBe(true);
  });
});