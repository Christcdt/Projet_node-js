import {
  HttpError,
  json,
  noContent,
  Route,
  type Context,
  v,
} from "@carnet/framework";
import { auth, optionalAuth } from "@carnet/framework/middlewares";
import { database } from "../kernel.ts";
import {
  canSee,
  countComments,
  deleteJourney,
  getJourney,
  listComments,
  listJourneys,
  listSteps,
  updateJourney,
  type JourneyFilters,
} from "../journeys/repo.ts";
import { detailV1, detailV2, toV1, toV2 } from "../journeys/present.ts";

const SIZE_MAX = 50;

const filtersSchema = v.object({
  author: v.optional(v.string({ min: 1 })),
  visibility: v.optional(v.oneOf(["public", "private"] as const)),
  q: v.optional(v.string({ min: 1 })),
  sort: v.withDefault(v.oneOf(["created", "steps", "comments"] as const), "created"),
  page: v.withDefault(v.int({ coerce: true, min: 1 }), 1),
  size: v.withDefault(v.int({ coerce: true, min: 1 }), 20),
});

const filtersOf = (ctx: Context): JourneyFilters => {
  const parsed = filtersSchema.parse(ctx.query.toObject());
  return { ...parsed, size: Math.min(parsed.size, SIZE_MAX) };
};

const list =
  (present: (journey: Parameters<typeof toV1>[0]) => object) =>
  async (ctx: Context) => {
    const filters = filtersOf(ctx);
    const { rows, total } = await listJourneys(
      database.executor(),
      filters,
      ctx.user?.id,
    );
    return json({
      data: rows.map(present),
      meta: { page: filters.page, size: filters.size, total },
    });
  };

// Requêtes partagées, présentation séparée : la même liste est exposée
// en v1 (forme réduite) et en v2 (forme détaillée). optionalAuth peuple
// ctx.user pour la règle « carnet privé visible par son autrice ».
Route.group({ middleware: [optionalAuth()] }, () => {
  Route.get("/journeys", list(toV1)).name("journeys.index");
});

Route.group({ version: 2, as: "v2.", middleware: [optionalAuth()] }, () => {
  Route.get("/journeys", list(toV2)).name("journeys.index");
});

// ─── JRN-04 : consultation d'un carnet ──────────────────────────────────────

const journeyIdOf = (ctx: Context): number => {
  const id = ctx.params["journeyId"];
  const parsed = id === undefined ? NaN : Number(id);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new HttpError(404, "JOURNEY_NOT_FOUND", "Carnet introuvable");
  }
  return parsed;
};

// Charge le carnet ou 404 : inexistant et privé d'une autre personne
// sont indistinguables, pour ne pas fuiter l'existence d'un privé.
const requireVisibleJourney = async (
  ctx: Context,
): Promise<Awaited<ReturnType<typeof getJourney>> & object> => {
  const journey = await getJourney(database.executor(), journeyIdOf(ctx));
  if (journey === undefined || !canSee(journey, ctx.user?.id)) {
    throw new HttpError(404, "JOURNEY_NOT_FOUND", "Carnet introuvable");
  }
  return journey;
};

const show = (version: "v1" | "v2") => async (ctx: Context) => {
  const journey = await requireVisibleJourney(ctx);
  const executor = database.executor();
  const [steps, comments, commentCount] = await Promise.all([
    listSteps(executor, journey.id),
    version === "v2" ? listComments(executor, journey.id) : Promise.resolve([]),
    countComments(executor, journey.id),
  ]);
  return version === "v1"
    ? json(detailV1(journey, steps, commentCount))
    : json(detailV2(journey, steps, comments, commentCount));
};

Route.group({ middleware: [optionalAuth()] }, () => {
  Route.get("/journeys/{journeyId}", show("v1")).name("journeys.show");
});

Route.group({ version: 2, as: "v2.", middleware: [optionalAuth()] }, () => {
  Route.get("/journeys/{journeyId}", show("v2")).name("journeys.show");
});

// ─── JRN-05 : mise à jour et suppression par la propriétaire ────────────────

const patchSchema = v.object({
  title: v.optional(v.string({ min: 1, max: 200 })),
  summary: v.optional(v.string({ max: 2000 })),
  visibility: v.optional(v.oneOf(["public", "private"] as const)),
  cover_path: v.optional(v.string({ min: 1 })),
});

// Invisible → 404 (même règle que la consultation) ; visible mais pas
// autrice → 403 ; autrice → 204.
const requireOwnedJourney = async (ctx: Context) => {
  const journey = await requireVisibleJourney(ctx);
  if (journey.author_id !== ctx.user?.id) {
    throw new HttpError(403, "FORBIDDEN", "Seule l'autrice peut modifier ce carnet");
  }
  return journey;
};

Route.group({ middleware: [auth()] }, () => {
  Route.patch("/journeys/{journeyId}", async (ctx) => {
    const journey = await requireOwnedJourney(ctx);
    const patch = patchSchema.parse(ctx.body);
    await updateJourney(database.executor(), journey.id, patch);
    return noContent();
  }).name("journeys.update");

  Route.delete("/journeys/{journeyId}", async (ctx) => {
    const journey = await requireOwnedJourney(ctx);
    await deleteJourney(database.executor(), journey.id);
    return noContent();
  }).name("journeys.destroy");
});
