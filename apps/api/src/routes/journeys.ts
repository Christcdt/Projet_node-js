import {
  created,
  HttpError,
  json,
  noContent,
  Route,
  select,
  serveFile,
  type Context,
  type Controller,
  type Infer,
  v,
} from "@carnet/framework";
import { auth, optionalAuth } from "@carnet/framework/middlewares";
import { database } from "../kernel.ts";
import { users } from "../db/tables.ts";
import {
  canSee,
  countComments,
  createJourney,
  deleteJourney,
  getJourney,
  listComments,
  listJourneys,
  listSteps,
  updateJourney,
  type JourneyFilters,
} from "../journeys/repo.ts";
import { detailV1, detailV2, toV1, toV2 } from "../journeys/present.ts";
import { removeJourneyFiles } from "../journeys/files.ts";
import {
  addStep,
  getJourneyStep,
  moveStep,
  stepCreateSchema,
  type StepCreate,
} from "../journeys/steps.ts";

const SIZE_MAX = 50;

const filtersSchema = v.object({
  author: v.optional(v.int({ coerce: true, min: 1 })),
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
  (present: (journey: Parameters<typeof toV1>[0], url: Context["url"]) => object) =>
  async (ctx: Context) => {
    const filters = filtersOf(ctx);
    const { rows, total } = await listJourneys(
      database.executor(),
      filters,
      ctx.user?.id,
    );
    return json({
      data: rows.map((journey) => present(journey, ctx.url)),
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

const journeyCover = async (ctx: Context) => {
  const journey = await requireVisibleJourney(ctx);
  if (journey.cover_path === null) {
    throw new HttpError(404, "NOT_FOUND", "Couverture introuvable");
  }
  return serveFile({ ...ctx, params: { path: journey.cover_path } });
};

const userIdOf = (ctx: Context): number => {
  const raw = ctx.params["userId"];
  const id = raw === undefined ? NaN : Number(raw);
  if (!Number.isSafeInteger(id) || id < 1) {
    throw new HttpError(404, "NOT_FOUND", "Utilisateur introuvable");
  }
  return id;
};

const avatarRow = v.object({
  avatar_path: v.nullable(v.string()),
});

const userAvatar = async (ctx: Context) => {
  const { rows } = await select(users, ["avatar_path"])
    .where("id", "=", userIdOf(ctx))
    .limit(1)
    .execute(database.executor());
  const row = rows[0];
  if (row === undefined) {
    throw new HttpError(404, "NOT_FOUND", "Avatar introuvable");
  }
  const avatar = avatarRow.parse(row).avatar_path;
  if (avatar === null) {
    throw new HttpError(404, "NOT_FOUND", "Avatar introuvable");
  }
  return serveFile({ ...ctx, params: { path: avatar } });
};

Route.group({ middleware: [optionalAuth()] }, () => {
  Route.get("/journeys/{journeyId}/cover", journeyCover).name("journeys.cover");
  Route.get("/users/{userId}/avatar", userAvatar).name("users.avatar");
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

type JourneyPatchBody = Infer<typeof patchSchema>;

const update: Controller<{}, JourneyPatchBody> = async (ctx) => {
  const journey = await requireOwnedJourney(ctx);
  const patch = ctx.body;
  const cover = ctx.files["cover"];
  const executor = database.executor();
  await updateJourney(executor, journey.id, {
    ...patch,
    ...(cover === undefined ? {} : { cover_path: cover.name }),
  });
  if (cover !== undefined && journey.cover_path !== null) {
    // La mise à jour est déjà validée : garder le nouveau fichier même si
    // l'ancien fichier ne peut pas être supprimé.
    await removeJourneyFiles([journey.cover_path], ctx.config.uploads.dir).catch(
      () => undefined,
    );
  }
  return noContent();
};

const destroy: Controller = async (ctx) => {
  const journey = await requireOwnedJourney(ctx);
  const executor = database.executor();
  const steps = await listSteps(executor, journey.id);
  await deleteJourney(executor, journey.id);
  await removeJourneyFiles(
    [journey.cover_path, ...steps.map((step) => step.photo_path)],
    ctx.config.uploads.dir,
  );
  return noContent();
};

Route.group({ middleware: [auth()] }, () => {
  Route.patch("/journeys/{journeyId}", update, {
    upload: { field: "cover", required: false },
    body: patchSchema,
  }).name("journeys.update");

  Route.delete("/journeys/{journeyId}", destroy).name("journeys.destroy");
});

// ─── STP-01 / STP-02 : ajout et déplacement des étapes ─────────────────────

const stepIdOf = (ctx: Context): number => {
  const raw = ctx.params["stepId"];
  const id = raw === undefined ? NaN : Number(raw);
  if (!Number.isSafeInteger(id) || id < 1) {
    throw new HttpError(404, "NOT_FOUND", "Étape introuvable");
  }
  return id;
};

const stepShow: Controller = async (ctx) => {
  const journey = await requireVisibleJourney(ctx);
  const step = await getJourneyStep(
    database.executor(),
    journey.id,
    stepIdOf(ctx),
  );
  if (step === undefined) {
    throw new HttpError(404, "NOT_FOUND", "Étape introuvable");
  }
  return json(step);
};

const storeStep: Controller<Readonly<Record<string, string>>, StepCreate> = async (ctx) => {
  const journey = await requireOwnedJourney(ctx);
  const photo = ctx.files["photo"];
  const step = await database.transaction((tx) =>
    addStep(tx, journey.id, ctx.body, photo?.name),
  );
  return created(
    step,
    ctx.url("journeys.steps.show", {
      journeyId: journey.id,
      stepId: step.id,
    }),
  );
};

const movePositionSchema = v.object({
  position: v.int({ coerce: true }),
});

type MovePositionBody = Infer<typeof movePositionSchema>;

const moveStepController: Controller<Readonly<Record<string, string>>, MovePositionBody> = async (ctx) => {
  const journey = await requireOwnedJourney(ctx);
  await database.transaction((tx) =>
    moveStep(tx, journey.id, stepIdOf(ctx), ctx.body.position),
  );
  return noContent();
};

Route.group({ middleware: [optionalAuth()] }, () => {
  Route.get(
    "/journeys/{journeyId}/steps/{stepId}",
    stepShow,
  ).name("journeys.steps.show");
});

Route.group({ middleware: [auth()] }, () => {
  Route.post("/journeys/{journeyId}/steps", storeStep, {
    upload: { field: "photo", required: false },
    body: stepCreateSchema,
  }).name("journeys.steps.store");

  Route.patch(
    "/journeys/{journeyId}/steps/{stepId}/position",
    moveStepController,
    { body: movePositionSchema },
  ).name("journeys.steps.move");
});

// ─── JRN-03 : création d'un carnet avec couverture ──────────────────────────

const tagsSchema = v.schema<readonly string[]>((input, path) => {
  const values = input === undefined ? [] : Array.isArray(input) ? input : [input];
  const tags: string[] = [];
  for (const value of values) {
    if (typeof value !== "string") {
      return v.fail(path, "type", "doit être une chaîne ou une liste de chaînes");
    }
    tags.push(
      ...value
        .split(",")
        .map((tag) => tag.trim())
        .filter((tag) => tag.length > 0),
    );
  }
  return { ok: true, value: tags };
});

const createSchema = v.object({
  title: v.string({ min: 1, max: 200 }),
  summary: v.withDefault(v.string({ max: 2000 }), ""),
  visibility: v.withDefault(v.oneOf(["public", "private"] as const), "private"),
  tags: v.withDefault(tagsSchema, []),
});

const store: Controller<{}, Infer<typeof createSchema>> = async (ctx) => {
  const cover = ctx.files["cover"];
  const userId = ctx.user?.id;
  if (userId === undefined) {
    throw new HttpError(401, "UNAUTHENTICATED", "Authentification requise");
  }
  const id = await database.transaction((tx) =>
    createJourney(tx, userId, {
      title: ctx.body.title,
      summary: ctx.body.summary,
      visibility: ctx.body.visibility,
      tags: ctx.body.tags,
      ...(cover === undefined ? {} : { cover_path: cover.name }),
    }),
  );
  return created({ id }, ctx.url("journeys.show", { journeyId: id }));
};

Route.group({ middleware: [auth()] }, () => {
  Route.post("/journeys", store, {
    upload: { field: "cover", required: false },
    body: createSchema,
  })
    .name("journeys.store");
});
