import {
  json,
  Route,
  type Context,
  v,
} from "@carnet/framework";
import { optionalAuth } from "@carnet/framework/middlewares";
import { database } from "../kernel.ts";
import { listJourneys, type JourneyFilters } from "../journeys/repo.ts";
import { toV1, toV2 } from "../journeys/present.ts";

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
