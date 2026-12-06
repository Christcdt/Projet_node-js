import {
  HttpError,
  htmlSerializer,
  json,
  noContent,
  respond,
  Route,
  type Context,
  type Controller,
  type Infer,
  v,
} from "@carnet/framework";
import { auth, optionalAuth } from "@carnet/framework/middlewares";
import { comments } from "../db/tables.ts";
import { database } from "../kernel.ts";
import { renderCommentsHtml } from "../html.ts";
import {
  createComment,
  findActiveComment,
  findReadable,
  listJourneyComments,
  softDeleteComment,
} from "../journeys/repo.ts";

const journeyIdOf = (ctx: Context): number => {
  const raw = ctx.params["journeyId"];
  const id = raw === undefined ? NaN : Number(raw);
  if (!Number.isSafeInteger(id) || id < 1) {
    throw new HttpError(404, "JOURNEY_NOT_FOUND", "Carnet introuvable");
  }
  return id;
};

const commentIdOf = (ctx: Context): number => {
  const raw = ctx.params["commentId"];
  const id = raw === undefined ? NaN : Number(raw);
  if (!Number.isSafeInteger(id) || id < 1) {
    throw new HttpError(404, "NOT_FOUND", "Commentaire introuvable");
  }
  return id;
};

const listQuerySchema = v.object({
  page: v.withDefault(v.int({ coerce: true, min: 1 }), 1),
  size: v.withDefault(v.int({ coerce: true, min: 1 }), 20),
});

const MAX_SIZE = 50;

const list: Controller = async (ctx) => {
  const journey = await findReadable(
    database.executor(),
    journeyIdOf(ctx),
    ctx.user?.id,
  );
  const filters = listQuerySchema.parse(ctx.query.toObject());
  const size = Math.min(filters.size, MAX_SIZE);
  const result = await listJourneyComments(
    database.executor(),
    journey.id,
    filters.page,
    size,
  );
  return json({
    data: result.rows.map((comment) => ({
      id: comment.id,
      author: comment.author_name,
      content: comment.content,
      createdAt: comment.created_at.toISOString(),
    })),
    meta: { page: filters.page, size, total: result.total },
  });
};

const html: Controller = async (ctx) => {
  const journey = await findReadable(
    database.executor(),
    journeyIdOf(ctx),
    ctx.user?.id,
  );
  const { rows } = await listJourneyComments(database.executor(), journey.id, 1, 50);
  const body = renderCommentsHtml(rows.map((comment) => ({
    author: comment.author_name,
    content: comment.content,
  })));
  return respond(body, htmlSerializer);
};

const createSchema = v.object({
  content: v.string({ min: 1, max: 2000 }),
});

type CreateCommentBody = Infer<typeof createSchema>;

const store: Controller<Readonly<Record<string, string>>, CreateCommentBody> = async (ctx) => {
  const journey = await findReadable(
    database.executor(),
    journeyIdOf(ctx),
    ctx.user?.id,
  );
  const authorId = ctx.user?.id;
  if (authorId === undefined) {
    throw new HttpError(401, "UNAUTHENTICATED", "Authentification requise");
  }
  const id = await createComment(
    database.executor(),
    journey.id,
    authorId,
    ctx.body.content,
  );
  return json({ id }, 201);
};

const destroy: Controller = async (ctx) => {
  const userId = ctx.user?.id;
  if (userId === undefined) {
    throw new HttpError(401, "UNAUTHENTICATED", "Authentification requise");
  }
  const comment = await findActiveComment(database.executor(), commentIdOf(ctx));
  if (comment === undefined) {
    throw new HttpError(404, "NOT_FOUND", "Commentaire introuvable");
  }
  const journey = await findReadable(database.executor(), comment.journey_id, userId);
  if (comment.author_id !== userId && journey.author_id !== userId) {
    throw new HttpError(403, "FORBIDDEN", "Accès refusé");
  }
  await softDeleteComment(database.executor(), comment.id);
  return noContent();
};

Route.group({ middleware: [optionalAuth()] }, () => {
  Route.get("/journeys/{journeyId}/comments", list)
    .name("journeys.comments.index");
  Route.get("/journeys/{journeyId}/comments.html", html)
    .name("journeys.comments.html");
});

Route.group({ middleware: [auth()] }, () => {
  Route.post("/journeys/{journeyId}/comments", store, { body: createSchema })
    .name("journeys.comments.store");
  Route.delete("/comments/{commentId}", destroy)
    .name("comments.destroy");
});
