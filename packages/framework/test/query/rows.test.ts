import { describe, expect, it } from "vitest";
import type { Executor } from "../../src/query/connection.ts";
import { select } from "../../src/query/select.ts";
import { QueryError, table } from "../../src/query/table.ts";
import { deleteFrom, insertInto, update } from "../../src/query/write.ts";
import { object } from "../../src/validation/composites.ts";
import { date, int, string } from "../../src/validation/scalars.ts";

const journeys = table("journeys", ["id", "title", "created_at"] as const);
const JourneyRow = object({ id: int({ coerce: true }), title: string(), created_at: date() });

const executorWith = (rows: unknown[]): Executor => ({ query: async () => ({ rows }) });
const caught = async (run: () => unknown): Promise<unknown> => {
  try {
    await run();
  } catch (error) {
    return error;
  }
  return undefined;
};

describe("execute(exécuteur, schéma)", () => {
  const created = new Date("2026-12-01T10:00:00Z");

  it("valide chaque ligne et renvoie des lignes typées par le schéma", async () => {
    // pg renvoie les bigint en chaîne : int({ coerce: true }) les convertit.
    const executor = executorWith([{ id: "1", title: "Lisbonne", created_at: created, extra: "ignoré" }]);
    const list: { id: number; title: string; created_at: Date }[] = await select(journeys, ["id", "title", "created_at"]).execute(
      executor,
      JourneyRow,
    );
    expect(list).toEqual([{ id: 1, title: "Lisbonne", created_at: created }]);
  });

  it("aucune ligne : liste vide", async () => {
    expect(await select(journeys, ["id"]).execute(executorWith([]), JourneyRow)).toEqual([]);
  });

  it("ligne invalide : QueryError (erreur serveur) qui nomme la ligne et le champ, sans la valeur", async () => {
    const executor = executorWith([{ id: 1, title: "ok", created_at: created }, { id: "x", title: "secret", created_at: created }]);
    const error = await caught(() => select(journeys, ["id"]).execute(executor, JourneyRow));
    expect(error instanceof QueryError).toBe(true);
    const message = error instanceof Error ? error.message : "";
    expect(message.includes("Ligne 1 invalide")).toBe(true);
    expect(message.includes("id : doit être un entier")).toBe(true);
    expect(message.includes("secret")).toBe(false);
  });

  it("ligne qui n'est pas un objet : message sur la ligne entière", async () => {
    const error = await caught(() => select(journeys, ["id"]).execute(executorWith([42]), JourneyRow));
    expect(error instanceof Error ? error.message : "").toBe("Ligne 0 invalide : (ligne) : doit être un objet");
  });

  it("sans schéma : les lignes brutes, comme avant", async () => {
    const result = await select(journeys, ["id"]).execute(executorWith([{ id: "1" }]));
    expect(result).toEqual({ rows: [{ id: "1" }] });
  });

  it("fonctionne aussi avec insertInto, update et deleteFrom (RETURNING)", async () => {
    const executor = executorWith([{ id: 7, title: "x", created_at: created }]);
    const expected = [{ id: 7, title: "x", created_at: created }];
    expect(await insertInto(journeys).values({ title: "x" }).returning("id").execute(executor, JourneyRow)).toEqual(expected);
    expect(await update(journeys).set({ title: "x" }).where("id", "=", 7).returning("id").execute(executor, JourneyRow)).toEqual(expected);
    expect(await deleteFrom(journeys).where("id", "=", 7).returning("id").execute(executor, JourneyRow)).toEqual(expected);
  });

  it("une requête refusée n'atteint jamais l'exécuteur", async () => {
    let calls = 0;
    const executor: Executor = { query: async () => (calls++, { rows: [] }) };
    const error = await caught(() => update(journeys).set({ title: "x" }).execute(executor, JourneyRow));
    expect(error instanceof QueryError).toBe(true);
    expect(calls).toBe(0);
  });

  it("vérifie le typage : le résultat suit le schéma (npm run typecheck)", () => {
    const typeErrors = async () => {
      const list = await select(journeys, ["id"]).execute(executorWith([]), JourneyRow);
      // @ts-expect-error title est une string, pas un nombre
      const wrong: number = list[0]?.title;
      return wrong;
    };
    expect(typeof typeErrors).toBe("function");
  });
});