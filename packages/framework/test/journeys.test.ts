import { describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { Executor } from "../src/query/connection.ts";
import { createDb } from "../src/query/db.ts";
import {
  canSee,
  countComments,
  createComment,
  deleteJourney,
  findActiveComment,
  findReadable,
  getJourney,
  listComments,
  listJourneyComments,
  listJourneys,
  listSteps,
  updateJourney,
  softDeleteComment,
} from "../../../apps/api/src/journeys/repo.ts";
import {
  detailV1,
  detailV2,
  toV1,
  toV2,
} from "../../../apps/api/src/journeys/present.ts";
import { removeJourneyFiles } from "../../../apps/api/src/journeys/files.ts";
import { addStep, moveStep } from "../../../apps/api/src/journeys/steps.ts";
import { escapeHtml, renderCommentsHtml } from "../../../apps/api/src/html.ts";

const row = {
  id: 1,
  author_id: 7,
  title: "Islande",
  summary: "Road-trip",
  created_at: new Date("2026-01-01"),
  updated_at: new Date("2026-02-01"),
  cover_path: "u/cover.jpg",
  author: "Alice",
  author_avatar: "u/alice.png",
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

  it("filtre par identifiant numérique de l'autrice", async () => {
    const calls: string[] = [];
    await listJourneys(
      executorOf([[row]], calls),
      { ...filters, author: 7 },
      undefined,
    );
    expect(calls[0]).toContain('"journeys"."author_id" = $2');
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
    const url = (name: string, params?: Readonly<Record<string, string | number>>) =>
      `${name}/${params?.userId ?? params?.journeyId}`;
    const v2 = toV2(journey, url);
    expect(v2).toMatchObject({
      id: 1,
      author: {
        id: 7,
        displayName: "Alice",
        avatarUrl: "users.avatar/7",
      },
      coverUrl: "journeys.cover/1",
      tags: ["été", "nord"],
      commentCount: 5,
    });
    // L'ajout de v2 ne change pas les clés partagées avec v1.
    expect({ id: v2.id, title: v2.title, summary: v2.summary, stepCount: v2.stepCount })
      .toMatchObject({ id: 1, title: "Islande", stepCount: 3 });
  });
});

// ─── JRN-04 : consultation ──────────────────────────────────────────────────

const detail = {
  id: 1,
  author_id: 7,
  title: "Islande",
  summary: "Road-trip",
  cover_path: null,
  visibility: "private",
  created_at: new Date("2026-01-01"),
  updated_at: new Date("2026-02-01"),
  author: "Alice",
};

describe("canSee", () => {
  it("un carnet privé n'est visible que par son autrice", () => {
    expect(canSee(detail, 7)).toBe(true);
    expect(canSee(detail, 8)).toBe(false);
    expect(canSee(detail, undefined)).toBe(false);
  });
  it("un carnet public est visible par tous", () => {
    const pub = { ...detail, visibility: "public" };
    expect(canSee(pub, undefined)).toBe(true);
    expect(canSee(pub, 8)).toBe(true);
  });
});

describe("findReadable", () => {
  it("renvoie 404 pour un carnet privé non lisible", async () => {
    await expect(findReadable(executorOf([[detail]]), 1, 8))
      .rejects.toMatchObject({ status: 404, code: "JOURNEY_NOT_FOUND" });
  });
});

describe("comments", () => {
  it("échappe le texte HTML sans modifier le texte stocké", async () => {
    const raw = "<script>alert('x')</script> & \"y\"";
    expect(escapeHtml(raw)).toBe("&lt;script&gt;alert(&#39;x&#39;)&lt;/script&gt; &amp; &quot;y&quot;");
    expect(renderCommentsHtml([{ author: "<b>Alice</b>", content: raw }]))
      .toContain("&lt;script&gt;alert(&#39;x&#39;)&lt;/script&gt;");

    const calls: { text: string; values: readonly unknown[] }[] = [];
    const executor: Executor = {
      async query(text, values) {
        calls.push({ text, values });
        return { rows: [{ id: 21 }] };
      },
    };
    expect(await createComment(executor, 3, 7, raw)).toBe(21);
    expect(calls[0]?.values).toEqual([3, 7, raw]);
  });

  it("liste les commentaires actifs avec auteur, ordre, limite, offset et total", async () => {
    const calls: { text: string; values: readonly unknown[] }[] = [];
    const executor: Executor = {
      async query(text, values) {
        calls.push({ text, values });
        return { rows: [{
          id: 2,
          journey_id: 3,
          author_id: 7,
          content: "Texte brut",
          created_at: new Date("2026-03-01"),
          author_name: "Alice",
          total: 9,
        }] };
      },
    };
    const result = await listJourneyComments(executor, 3, 2, 5);
    expect(result.total).toBe(9);
    expect(result.rows[0]?.author_name).toBe("Alice");
    expect(calls[0]?.text).toContain('"comments"."deleted_at" IS NULL');
    expect(calls[0]?.text).toContain('ORDER BY "comments"."created_at" ASC');
    expect(calls[0]?.text).toContain('COUNT(*) OVER() AS "total"');
    expect(calls[0]?.values).toEqual([3, 5, 5]);
  });

  it("retourne le total même quand la page demandée est vide", async () => {
    const calls: string[] = [];
    const result = await listJourneyComments(
      executorOf([[], [{ comment_count: 7 }]], calls),
      3,
      5,
      10,
    );
    expect(result).toEqual({ rows: [], total: 7 });
    expect(calls).toHaveLength(2);
  });

  it("ignore les commentaires déjà supprimés et pose deleted_at", async () => {
    const calls: { text: string; values: readonly unknown[] }[] = [];
    const executor: Executor = {
      async query(text, values) {
        calls.push({ text, values });
        return { rows: calls.length === 1
          ? [{ id: 4, journey_id: 3, author_id: 7 }]
          : [] };
      },
    };
    expect(await findActiveComment(executor, 4)).toMatchObject({ journey_id: 3, author_id: 7 });
    await softDeleteComment(executor, 4);
    expect(calls[0]?.text).toContain('"comments"."deleted_at" IS NULL');
    expect(calls[1]?.text).toContain('"deleted_at" = $1');
    expect(calls[1]?.text).toContain('"comments"."deleted_at" IS NULL');
  });

  it("ne compte pas les commentaires supprimés", async () => {
    const calls: string[] = [];
    const total = await countComments(
      executorOf([[{ comment_count: 2 }]], calls),
      3,
    );
    expect(total).toBe(2);
    expect(calls[0]).toContain('SELECT COUNT("comments"."id")');
    expect(calls[0]).toContain('"comments"."deleted_at" IS NULL');
  });
});

describe("getJourney / listSteps / listComments", () => {
  it("joint l'auteur et renvoie undefined si absent", async () => {
    const calls: string[] = [];
    const found = await getJourney(executorOf([[detail]], calls), 1);
    expect(calls[0]).toContain('INNER JOIN "users" ON "journeys"."author_id" = "users"."id"');
    expect(found?.author).toBe("Alice");
    const missing = await getJourney(executorOf([[]]), 99);
    expect(missing).toBeUndefined();
  });

  it("trie les étapes par position", async () => {
    const calls: string[] = [];
    await listSteps(executorOf([[]], calls), 1);
    expect(calls[0]).toContain('ORDER BY "steps"."position" ASC');
    expect(calls[0]).toContain('"steps"."journey_id" = $1');
  });

  it("ne liste que les commentaires non supprimés, 20 premiers", async () => {
    const calls: string[] = [];
    await listComments(executorOf([[]], calls), 1);
    expect(calls[0]).toContain('"comments"."deleted_at" IS NULL');
    expect(calls[0]).toContain("LIMIT $2");
    expect(calls[0]).toContain('ORDER BY "comments"."created_at" ASC');
  });
});

// ─── JRN-05 : droits de la propriétaire ─────────────────────────────────────

describe("updateJourney / deleteJourney", () => {
  it("met à jour uniquement les champs fournis, avec updated_at", async () => {
    const calls: string[] = [];
    const values: unknown[][] = [];
    const executor: Executor = {
      async query(text: string, v: readonly unknown[]) {
        calls.push(text);
        values.push([...v]);
        return { rows: [] };
      },
    };
    await updateJourney(executor, 1, { title: "Nouveau" });
    expect(calls[0]).toContain('UPDATE "journeys" SET');
    expect(calls[0]).toContain('"updated_at" = $2');
    expect(calls[0]).toContain('WHERE "journeys"."id" = $3');
    expect(values[0]?.[0]).toBe("Nouveau");
    await deleteJourney(executor, 1);
    expect(calls[1]).toContain('DELETE FROM "journeys" WHERE "journeys"."id" = $1');
  });
});

describe("removeJourneyFiles", () => {
  it("supprime les fichiers liés une seule fois et ignore les chemins absents", async () => {
    const directory = await mkdtemp(join(tmpdir(), "carnet-journey-files-"));
    const cover = join(directory, "cover.png");
    await writeFile(cover, "cover");

    try {
      await removeJourneyFiles(
        ["cover.png", "cover.png", null, "already-removed.png"],
        directory,
      );
      await expect(readFile(cover)).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe("addStep / moveStep", () => {
  const trackedPositions = () => {
    const positions = [1, 2, 3, 4].map((position) => ({ id: position, position }));
    const calls: { text: string; values: readonly unknown[] }[] = [];
    const executor: Executor = {
      async query(text, values) {
        calls.push({ text, values });
        if (calls.length === 1) return { rows: positions.map((step) => ({ ...step })) };
        if (calls.length === 2) {
          const delta = Number(values[0]);
          const from = Number(values[2]);
          const to = Number(values[3]);
          for (const step of positions) {
            const affected = text.includes('"position" >= $3')
              ? step.position >= from && step.position < to
              : step.position > from && step.position <= to;
            if (affected) step.position += delta;
          }
        } else {
          const target = Number(values[0]);
          const id = Number(values[2]);
          const step = positions.find((candidate) => candidate.id === id);
          if (step) step.position = target;
        }
        return { rows: [] };
      },
    };
    return { calls, positions, executor };
  };

  it("insère une étape en position demandée et décale les suivantes", async () => {
    const calls: { text: string; values: readonly unknown[] }[] = [];
    const happenedOn = new Date("2026-03-12T00:00:00.000Z");
    const executor: Executor = {
      async query(text, values) {
        calls.push({ text, values });
        if (calls.length === 1) return { rows: [{ last_position: 3 }] };
        if (calls.length === 3) {
          return {
            rows: [{
              id: 8,
              journey_id: 1,
              title: "Arrivée",
              description: "",
              photo_path: "photo.png",
              position: 1,
              happened_on: happenedOn,
            }],
          };
        }
        return { rows: [] };
      },
    };
    const step = await addStep(createDb(executor), 1, {
      title: "Arrivée",
      description: "",
      date: happenedOn,
      position: 1,
    }, "photo.png");

    expect(step).toMatchObject({ id: 8, position: 1, photo_path: "photo.png" });
    expect(calls[0]?.text).toContain('MAX("steps"."position") AS "last_position"');
    expect(calls[1]?.text).toContain('"position" = "position" + $1');
    expect(calls[1]?.values).toEqual([1, 1, 1]);
    expect(calls[2]?.text).toContain('INSERT INTO "steps"');
  });

  it("déplace une étape vers l'avant et compacte l'intervalle", async () => {
    const { calls, positions, executor } = trackedPositions();
    await moveStep(createDb(executor), 1, 4, 2);

    expect(calls[0]?.text).toContain("FOR UPDATE");
    expect(calls[1]?.values).toEqual([1, 1, 2, 4]);
    expect(calls[1]?.text).toContain('"steps"."position" >= $3 AND "steps"."position" < $4');
    expect(calls[2]?.values).toEqual([2, 1, 4]);
    expect(positions.sort((a, b) => a.position - b.position).map((step) => step.id))
      .toEqual([1, 4, 2, 3]);
  });

  it("déplace une étape vers l'arrière, borne à la fin et évite les écritures si inchangée", async () => {
    const backwards = trackedPositions();
    await moveStep(createDb(backwards.executor), 1, 1, 9);
    expect(backwards.calls).toHaveLength(3);
    expect(backwards.calls[1]?.values).toEqual([-1, 1, 1, 4]);
    expect(backwards.calls[2]?.values).toEqual([4, 1, 1]);
    expect(backwards.positions.sort((a, b) => a.position - b.position).map((step) => step.id))
      .toEqual([2, 3, 4, 1]);

    const unchanged = trackedPositions();
    await moveStep(createDb(unchanged.executor), 1, 2, 2);
    expect(unchanged.calls).toHaveLength(1);
    expect(unchanged.positions.map((step) => step.position)).toEqual([1, 2, 3, 4]);
  });
});

describe("présentation du détail", () => {
  const step = {
    id: 9,
    title: "Cascade",
    description: "Seljalandsfoss",
    photo_path: "u/step.jpg",
    position: 2,
    happened_on: new Date("2026-01-03"),
  };
  const comment = {
    id: 5,
    content: "Magnifique !",
    created_at: new Date("2026-01-04"),
    author: "Bob",
  };

  it("v1 : carnet, auteur, étapes, nombre de commentaires", () => {
    const d = detailV1(detail, [step], 12);
    expect(d).toMatchObject({
      id: 1, author: "Alice", commentCount: 12, coverUrl: null,
    });
    expect(d.steps[0]).toMatchObject({ position: 2, title: "Cascade" });
    expect("comments" in d).toBe(false);
    expect("updatedAt" in d).toBe(false);
  });

  it("v2 : ajoute commentaires et updatedAt", () => {
    const d = detailV2(detail, [step], [comment], 12);
    expect(d.comments[0]).toMatchObject({ author: "Bob", content: "Magnifique !" });
    expect(d.commentCount).toBe(12);
    expect("updatedAt" in d).toBe(true);
  });
});

// ─── JRN-03 : création avec couverture ──────────────────────────────────────

describe("createJourney", () => {
  it("insère le carnet avec author_id du jeton, pas du corps", async () => {
    const calls: { text: string; values: readonly unknown[] }[] = [];
    const executor: Executor = {
      async query(text: string, values: readonly unknown[]) {
        calls.push({ text, values });
        return calls.length === 1 ? { rows: [{ id: 42 }] } : { rows: [] };
      },
    };
    const { createJourney } = await import("../../../apps/api/src/journeys/repo.ts");
    const id = await createJourney(executor, 7, {
      title: "Islande",
      summary: "Road-trip",
      visibility: "public",
      cover_path: "u/cover.jpg",
      tags: ["été", "nord"],
    });
    expect(id).toBe(42);
    expect(calls[0]?.text).toContain(
      'INSERT INTO "journeys" ("author_id", "title", "summary", "visibility", "cover_path")',
    );
    expect(calls[0]?.values[0]).toBe(7);
    expect(calls[0]?.text).toContain('RETURNING "id"');
    // Un tag = une ligne dans journey_tags, dans le même contexte.
    expect(calls[1]?.text).toContain('INSERT INTO "journey_tags" ("journey_id", "tag")');
    expect(calls[1]?.values).toEqual([42, "été"]);
    expect(calls[2]?.values).toEqual([42, "nord"]);
  });

  it("omet cover_path quand aucune couverture n'est fournie", async () => {
    const calls: string[] = [];
    const executor: Executor = {
      async query(text: string) {
        calls.push(text);
        return calls.length === 1 ? { rows: [{ id: 1 }] } : { rows: [] };
      },
    };
    const { createJourney } = await import("../../../apps/api/src/journeys/repo.ts");
    await createJourney(executor, 7, {
      title: "t", summary: "", visibility: "private", tags: [],
    });
    expect(calls[0]).not.toContain("cover_path");
  });
});
