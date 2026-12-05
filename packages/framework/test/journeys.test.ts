import { describe, expect, it } from "vitest";
import type { Executor } from "../src/query/connection.ts";
import { listJourneys } from "../../../apps/api/src/journeys/repo.ts";
import { toV1, toV2 } from "../../../apps/api/src/journeys/present.ts";

const row = {
  id: 1,
  title: "Islande",
  summary: "Road-trip",
  created_at: new Date("2026-01-01"),
  updated_at: new Date("2026-02-01"),
  cover_path: "u/cover.jpg",
  author: "Alice",
  step_count: 3,
  comment_count: 5,
  total: 12,
};

const filters = {
  sort: "created" as const,
  page: 1,
  size: 20,
};

const executorOf = (rows: unknown[][], calls: string[] = []): Executor => ({
  async query(text: string) {
    calls.push(text);
    return { rows: rows[calls.length - 1] ?? [] };
  },
});

describe("listJourneys", () => {
  it("restreint aux carnets publics pour un anonyme", async () => {
    const calls: string[] = [];
    await listJourneys(executorOf([[row]], calls), filters, undefined);
    expect(calls[0]).toContain('AND "journeys"."visibility" = $1');
  });

  it("ajoute « ou auteur = moi » pour un utilisateur connecté", async () => {
    const calls: string[] = [];
    await listJourneys(executorOf([[row]], calls), filters, 7);
    expect(calls[0]).toContain(
      '("journeys"."visibility" = $1 OR "journeys"."author_id" = $2)',
    );
  });

  it("compte les étapes et seuls les commentaires non supprimés", async () => {
    const calls: string[] = [];
    await listJourneys(executorOf([[row]], calls), filters, undefined);
    expect(calls[0]).toContain('COUNT(DISTINCT "steps"."id") AS "step_count"');
    expect(calls[0]).toContain('COUNT(DISTINCT "comments"."id") AS "comment_count"');
    expect(calls[0]).toContain(
      '("comments"."id" IS NULL OR "comments"."deleted_at" IS NULL)',
    );
  });

  it("applique la recherche plein texte, le tri par étapes et la pagination", async () => {
    const calls: string[] = [];
    await listJourneys(
      executorOf([[row]], calls),
      { ...filters, q: "road", sort: "steps", page: 2, size: 10 },
      undefined,
    );
    expect(calls[0]).toContain(
      `"journeys"."search" @@ plainto_tsquery('french', $2)`,
    );
    expect(calls[0]).toContain('ORDER BY "step_count" DESC');
    expect(calls[0]).toContain("LIMIT $3");
    expect(calls[0]).toContain("OFFSET $4");
  });

  it("lit le total en ligne et rattache les tags de la seconde requête", async () => {
    const result = await listJourneys(
      executorOf([[row], [{ journey_id: 1, tag: "été" }]]),
      filters,
      undefined,
    );
    expect(result.total).toBe(12);
    expect(result.rows[0]?.tags).toEqual(["été"]);
    expect(result.rows[0]?.step_count).toBe(3);
  });

  it("renvoie un total nul sans ligne et ne relance pas de requête de tags", async () => {
    const calls: string[] = [];
    const result = await listJourneys(executorOf([[]], calls), filters, undefined);
    expect(result).toEqual({ rows: [], total: 0 });
    expect(calls).toHaveLength(1);
  });
});

describe("présentation", () => {
  const journey = {
    ...row,
    tags: ["été", "nord"],
  };

  it("fige la forme v1 : id, title, summary, createdAt, stepCount", () => {
    expect(Object.keys(toV1(journey)).sort()).toEqual(
      ["createdAt", "id", "stepCount", "summary", "title"].sort(),
    );
  });

  it("enrichit v2 avec auteur, coverUrl, tags, commentCount, updatedAt", () => {
    const v2 = toV2(journey);
    expect(v2).toMatchObject({
      id: 1,
      author: "Alice",
      coverUrl: "u/cover.jpg",
      tags: ["été", "nord"],
      commentCount: 5,
    });
    // L'ajout de v2 ne change pas les clés partagées avec v1.
    expect({ id: v2.id, title: v2.title, summary: v2.summary, stepCount: v2.stepCount })
      .toMatchObject({ id: 1, title: "Islande", stepCount: 3 });
  });
});
