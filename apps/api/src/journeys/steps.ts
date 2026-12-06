import {
  HttpError,
  increment,
  insertInto,
  select,
  update,
  type Db,
  type Executor,
  type Schema,
  v,
} from "@carnet/framework";
import { steps } from "../db/tables.ts";

const stepRow: Schema<JourneyStep> = v.object({
  id: v.int({ coerce: true }),
  journey_id: v.int({ coerce: true }),
  title: v.string(),
  description: v.string(),
  photo_path: v.nullable(v.string()),
  position: v.int({ coerce: true }),
  happened_on: v.date({ coerce: true }),
});

export type JourneyStep = Readonly<{
  id: number;
  journey_id: number;
  title: string;
  description: string;
  photo_path: string | null;
  position: number;
  happened_on: Date;
}>;

export const stepCreateSchema = v.object({
  title: v.string({ min: 1, max: 200 }),
  description: v.withDefault(v.string(), ""),
  date: v.date({ coerce: true }),
  position: v.optional(v.int({ coerce: true, min: 1 })),
});

export type StepCreate = v.Infer<typeof stepCreateSchema>;

const positionRow = v.object({
  id: v.int({ coerce: true }),
  position: v.int({ coerce: true }),
});

const lastPositionRow = v.object({
  last_position: v.nullable(v.int({ coerce: true })),
});

export const addStep = async (
  tx: Db,
  journeyId: number,
  input: StepCreate,
  photoPath: string | undefined,
): Promise<JourneyStep> => {
  const [last] = await tx.from(steps)
    .max("position", "last_position")
    .where("journey_id", "=", journeyId)
    .execute(lastPositionRow);
  const end = (last?.last_position ?? 0) + 1;
  const position = Math.min(input.position ?? end, end);

  await update(steps)
    .set({ position: increment("position", 1) })
    .where("journey_id", "=", journeyId)
    .where("position", ">=", position)
    .execute(tx);

  const [created] = await insertInto(steps)
    .values({
      journey_id: journeyId,
      title: input.title,
      description: input.description,
      happened_on: input.date,
      position,
      photo_path: photoPath ?? null,
    })
    .returning("id", "journey_id", "title", "description", "photo_path", "position", "happened_on")
    .execute(tx, stepRow);
  if (created === undefined) throw new Error("INSERT steps sans ligne retournée");
  return created;
};

export const moveStep = async (
  tx: Db,
  journeyId: number,
  stepId: number,
  requestedPosition: number,
): Promise<void> => {
  const all = await tx.from(steps)
    .select("id", "position")
    .where("journey_id", "=", journeyId)
    .forUpdate()
    .execute(positionRow);
  const step = all.find((candidate) => candidate.id === stepId);
  if (step === undefined) {
    throw new HttpError(404, "NOT_FOUND", "Étape introuvable");
  }

  const target = Math.max(1, Math.min(requestedPosition, all.length));
  const from = step.position;
  if (target === from) return;

  if (target < from) {
    await update(steps)
      .set({ position: increment("position", 1) })
      .where("journey_id", "=", journeyId)
      .where("position", ">=", target)
      .where("position", "<", from)
      .execute(tx);
  } else {
    await update(steps)
      .set({ position: increment("position", -1) })
      .where("journey_id", "=", journeyId)
      .where("position", ">", from)
      .where("position", "<=", target)
      .execute(tx);
  }

  await update(steps)
    .set({ position: target })
    .where("journey_id", "=", journeyId)
    .where("id", "=", step.id)
    .execute(tx);
};

export const getJourneyStep = async (
  executor: Executor,
  journeyId: number,
  stepId: number,
): Promise<JourneyStep | undefined> => {
  const { rows } = await select(steps, [
    "id",
    "journey_id",
    "title",
    "description",
    "photo_path",
    "position",
    "happened_on",
  ])
    .where("journey_id", "=", journeyId)
    .where("id", "=", stepId)
    .limit(1)
    .execute(executor);
  const row = rows[0];
  return row === undefined ? undefined : stepRow.parse(row);
};
