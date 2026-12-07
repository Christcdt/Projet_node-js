import {
  deleteFrom,
  HttpError,
  insertInto,
  select,
  update,
  type Executor,
  type Infer,
  type Schema,
  v,
} from "@carnet/framework";
import {
  comments,
  journeys,
  journeyTags,
  steps,
  users,
} from "../db/tables.ts";

export type JourneySort = "created" | "steps" | "comments";

export type JourneyFilters = Readonly<{
  author?: number;
  visibility?: "public" | "private";
  q?: string;
  sort: JourneySort;
  page: number;
  size: number;
}>;

const journeyRow: Schema<JourneyRow> = v.object({
  id: v.int({ coerce: true }),
  author_id: v.int({ coerce: true }),
  title: v.string(),
  summary: v.string(),
  created_at: v.date(),
  updated_at: v.date(),
  cover_path: v.nullable(v.string()),
  author: v.string(),
  author_avatar: v.nullable(v.string()),
  step_count: v.int({ coerce: true }),
  comment_count: v.int({ coerce: true }),
  total: v.int({ coerce: true }),
});

export type JourneyRow = Readonly<{
  id: number;
  author_id: number;
  title: string;
  summary: string;
  created_at: Date;
  updated_at: Date;
  cover_path: string | null;
  author: string;
  author_avatar: string | null;
  step_count: number;
  comment_count: number;
  total: number;
}>;

const tagRow = v.object({
  journey_id: v.int({ coerce: true }),
  tag: v.string(),
});

export type ListedJourney = Omit<JourneyRow, "total"> &
  Readonly<{ tags: readonly string[] }>;

export type ListResult = Readonly<{
  rows: readonly ListedJourney[];
  total: number;
}>;

const ORDER: Record<JourneySort, "created_at" | "step_count" | "comment_count"> =
  {
    created: "created_at",
    steps: "step_count",
    comments: "comment_count",
  };

// Une seule requête de liste partagée par v1 et v2 ; seule la présentation
// diffère (toV1 / toV2).
export const listJourneys = async (
  executor: Executor,
  filters: JourneyFilters,
  userId: number | undefined,
): Promise<ListResult> => {
  // Carnets privés visibles par leur seule autrice :
  //   public, ou privé dont je suis l'auteur.
  let query = select(journeys, [
    "id",
    "title",
    "summary",
    "created_at",
    "updated_at",
    "cover_path",
  ])
    .innerJoin(users, "author_id", "users.id")
    .selectAs("users.display_name", "author")
    .selectAs("users.id", "author_id")
    .selectAs("users.avatar_path", "author_avatar")
    .leftJoin(steps, "id", "steps.journey_id")
    .leftJoin(comments, "id", "comments.journey_id")
    .countDistinct("steps.id", "step_count")
    .countDistinct("comments.id", "comment_count")
    // Les commentaires supprimés (deleted_at) ne comptent pas ; les carnets
    // sans commentaire survivent grâce au LEFT JOIN.
    .where("comments.id", "is null")
    .orWhere("comments.deleted_at", "is null")
    .groupBy(
      "id",
      "title",
      "summary",
      "created_at",
      "updated_at",
      "cover_path",
      "users.id",
      "users.display_name",
      "users.avatar_path",
    )
    .withTotal();

  if (userId === undefined) {
    query = query.where("visibility", "=", "public");
  } else {
    query = query
      .where("visibility", "=", "public")
      .orWhere("author_id", "=", userId);
  }

  if (filters.visibility !== undefined) {
    query = query.where("visibility", "=", filters.visibility);
  }
  if (filters.author !== undefined) {
    query = query.where("journeys.author_id", "=", filters.author);
  }
  if (filters.q !== undefined) {
    // Recherche plein texte : la colonne `search` est un tsvector généré
    // (titre + résumé, cf. 002_journeys.sql).
    query = query.where("search", "matches", filters.q);
  }

  query = query
    .orderBy(ORDER[filters.sort], "desc")
    .limit(filters.size)
    .offset((filters.page - 1) * filters.size);

  const { rows: rawRows } = await query.execute(executor);
  const rows = rawRows.map((row) => journeyRow.parse(row));

  const ids = rows.map((row) => row.id);
  const tagsByJourney = new Map<number, string[]>();
  if (ids.length > 0) {
    const { rows: tagRows } = await select(journeyTags, ["journey_id", "tag"])
      .where("journey_id", "in", ids)
      .execute(executor);
    for (const raw of tagRows) {
      const tag = tagRow.parse(raw);
      const list = tagsByJourney.get(tag.journey_id) ?? [];
      list.push(tag.tag);
      tagsByJourney.set(tag.journey_id, list);
    }
  }

  const first = rows[0];
  return {
    rows: rows.map(({ total: _total, ...row }) => ({
      ...row,
      tags: tagsByJourney.get(row.id) ?? [],
    })),
    total: first === undefined ? 0 : first.total,
  };
};

// ─── JRN-04 : consultation d'un carnet ──────────────────────────────────────

const journeyDetailRow: Schema<JourneyDetail> = v.object({
  id: v.int({ coerce: true }),
  author_id: v.int({ coerce: true }),
  title: v.string(),
  summary: v.string(),
  cover_path: v.nullable(v.string()),
  visibility: v.string(),
  created_at: v.date(),
  updated_at: v.date(),
  author: v.string(),
});

export type JourneyDetail = Readonly<{
  id: number;
  author_id: number;
  title: string;
  summary: string;
  cover_path: string | null;
  visibility: string;
  created_at: Date;
  updated_at: Date;
  author: string;
}>;

const stepRow: Schema<JourneyStep> = v.object({
  id: v.int({ coerce: true }),
  title: v.string(),
  description: v.string(),
  photo_path: v.nullable(v.string()),
  position: v.int({ coerce: true }),
  happened_on: v.date({ coerce: true }),
});

export type JourneyStep = Readonly<{
  id: number;
  title: string;
  description: string;
  photo_path: string | null;
  position: number;
  happened_on: Date;
}>;

const commentRow: Schema<JourneyComment> = v.object({
  id: v.int({ coerce: true }),
  content: v.string(),
  created_at: v.date(),
  author: v.string(),
});

export type JourneyComment = Readonly<{
  id: number;
  content: string;
  created_at: Date;
  author: string;
}>;

const pagedCommentRow: Schema<PagedJourneyComment> = v.object({
  id: v.int({ coerce: true }),
  journey_id: v.int({ coerce: true }),
  author_id: v.int({ coerce: true }),
  content: v.string(),
  created_at: v.date({ coerce: true }),
  author_name: v.string(),
  total: v.int({ coerce: true }),
});

export type PagedJourneyComment = Readonly<{
  id: number;
  journey_id: number;
  author_id: number;
  content: string;
  created_at: Date;
  author_name: string;
  total: number;
}>;

export type CommentPage = Readonly<{
  rows: readonly PagedJourneyComment[];
  total: number;
}>;

// Règle de visibilité partagée : public, ou privé dont je suis l'auteur.
export const canSee = (
  journey: Readonly<{ author_id: number; visibility: string }>,
  userId: number | undefined,
): boolean => journey.visibility === "public" || journey.author_id === userId;

export const getJourney = async (
  executor: Executor,
  id: number,
): Promise<JourneyDetail | undefined> => {
  const { rows } = await select(journeys, [
    "id",
    "author_id",
    "title",
    "summary",
    "cover_path",
    "visibility",
    "created_at",
    "updated_at",
  ])
    .innerJoin(users, "author_id", "users.id")
    .selectAs("users.display_name", "author")
    .where("id", "=", id)
    .execute(executor);
  const row = rows[0];
  return row === undefined ? undefined : journeyDetailRow.parse(row);
};

export const findReadable = async (
  executor: Executor,
  id: number,
  userId: number | undefined,
): Promise<JourneyDetail> => {
  const journey = await getJourney(executor, id);
  if (journey === undefined || !canSee(journey, userId)) {
    throw new HttpError(404, "JOURNEY_NOT_FOUND", "Carnet introuvable");
  }
  return journey;
};

export const listSteps = async (
  executor: Executor,
  journeyId: number,
): Promise<readonly JourneyStep[]> => {
  const { rows } = await select(steps, [
    "id",
    "title",
    "description",
    "photo_path",
    "position",
    "happened_on",
  ])
    .where("journey_id", "=", journeyId)
    .orderBy("position", "asc")
    .execute(executor);
  return rows.map((row) => stepRow.parse(row));
};

const countRow = v.object({ comment_count: v.int({ coerce: true }) });

export const countComments = async (
  executor: Executor,
  journeyId: number,
): Promise<number> => {
  const { rows } = await select(comments, [])
    .count("id", "comment_count")
    .where("journey_id", "=", journeyId)
    .where("deleted_at", "is null")
    .execute(executor);
  const first = rows[0];
  return first === undefined ? 0 : countRow.parse(first).comment_count;
};

const COMMENT_PAGE_SIZE = 20;

export const listComments = async (
  executor: Executor,
  journeyId: number,
): Promise<readonly JourneyComment[]> => {
  const { rows } = await listJourneyComments(executor, journeyId, 1, COMMENT_PAGE_SIZE);
  return rows.map((row) => commentRow.parse({
    id: row.id,
    content: row.content,
    created_at: row.created_at,
    author: row.author_name,
  }));
};

export const listJourneyComments = async (
  executor: Executor,
  journeyId: number,
  page: number,
  size: number,
): Promise<CommentPage> => {
  const { rows: rawRows } = await select(comments, [
    "id",
    "journey_id",
    "author_id",
    "content",
    "created_at",
  ])
    .innerJoin(users, "author_id", "users.id")
    .selectAs("users.display_name", "author_name")
    .where("journey_id", "=", journeyId)
    .where("deleted_at", "is null")
    .orderBy("created_at", "asc")
    .limit(size)
    .offset((page - 1) * size)
    .withTotal()
    .execute(executor);
  const rows = rawRows.map((row) => pagedCommentRow.parse(row));
  return {
    rows,
    total: rows[0]?.total ?? await countComments(executor, journeyId),
  };
};

const insertedCommentRow = v.object({ id: v.int({ coerce: true }) });

export const createComment = async (
  executor: Executor,
  journeyId: number,
  authorId: number,
  content: string,
): Promise<number> => {
  const { rows } = await insertInto(comments)
    .values({ journey_id: journeyId, author_id: authorId, content })
    .returning("id")
    .execute(executor);
  const row = rows[0];
  if (row === undefined) throw new Error("INSERT comments sans ligne retournée");
  return insertedCommentRow.parse(row).id;
};

const commentOwnerRow = v.object({
  id: v.int({ coerce: true }),
  journey_id: v.int({ coerce: true }),
  author_id: v.int({ coerce: true }),
});

export type CommentOwner = Infer<typeof commentOwnerRow>;

export const findActiveComment = async (
  executor: Executor,
  id: number,
): Promise<CommentOwner | undefined> => {
  const { rows } = await select(comments, ["id", "journey_id", "author_id"])
    .where("id", "=", id)
    .where("deleted_at", "is null")
    .limit(1)
    .execute(executor);
  const row = rows[0];
  return row === undefined ? undefined : commentOwnerRow.parse(row);
};

export const softDeleteComment = async (
  executor: Executor,
  id: number,
): Promise<void> => {
  await update(comments)
    .set({ deleted_at: new Date() })
    .where("id", "=", id)
    .where("deleted_at", "is null")
    .execute(executor);
};

// ─── JRN-05 : mise à jour et suppression par la propriétaire ────────────────

export type JourneyPatch = Readonly<{
  title?: string;
  summary?: string;
  visibility?: "public" | "private";
  cover_path?: string;
}>;

export const updateJourney = async (
  executor: Executor,
  id: number,
  patch: JourneyPatch,
): Promise<void> => {
  await update(journeys)
    .set({ ...patch, updated_at: new Date() })
    .where("id", "=", id)
    .execute(executor);
};

export const deleteJourney = async (
  executor: Executor,
  id: number,
): Promise<void> => {
  await deleteFrom(journeys).where("id", "=", id).execute(executor);
};

// ─── JRN-03 : création d'un carnet avec couverture ──────────────────────────

const insertedRow = v.object({ id: v.int({ coerce: true }) });

export type NewJourney = Readonly<{
  title: string;
  summary: string;
  visibility: "public" | "private";
  cover_path?: string;
  tags: readonly string[];
}>;

// À appeler dans database.transaction() : le carnet et ses tags sont
// insérés ensemble ou rien. author_id vient de ctx.user.id, jamais du corps.
export const createJourney = async (
  executor: Executor,
  authorId: number,
  input: NewJourney,
): Promise<number> => {
  const { rows } = await insertInto(journeys)
    .values({
      author_id: authorId,
      title: input.title,
      summary: input.summary,
      visibility: input.visibility,
      ...(input.cover_path === undefined ? {} : { cover_path: input.cover_path }),
    })
    .returning("id")
    .execute(executor);
  const first = rows[0];
  if (first === undefined) {
    throw new Error("INSERT journeys sans ligne retournée");
  }
  const id = insertedRow.parse(first).id;
  for (const tag of input.tags) {
    await insertInto(journeyTags)
      .values({ journey_id: id, tag })
      .execute(executor);
  }
  return id;
};
