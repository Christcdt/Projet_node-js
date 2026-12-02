import { expect, it } from "vitest";
import { errorBody, HttpError } from "../../framework/src/http/errors.ts";
import { array, object } from "../../framework/src/validation/composites.ts";
import { string } from "../../framework/src/validation/scalars.ts";
import { ValidationError } from "../../framework/src/validation/errors.ts";

const Journey = object({ title: string({ min: 3 }), tags: array(string({ max: 30 })) });

const caught = (run: () => unknown): unknown => {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
};

it("ValidationError est une HttpError 422 VALIDATION_FAILED", () => {
  const error = new ValidationError([]);
  expect(error instanceof HttpError).toBe(true);
  expect(error.name).toBe("ValidationError");
  expect([error.status, error.code, error.message]).toEqual([422, "VALIDATION_FAILED", "Données invalides"]);
});

it("parse lève ValidationError avec toutes les issues, et le corps 422 est complet", () => {
  const error = caught(() => Journey.parse({ title: "a", tags: ["ok", "ok", "x".repeat(31)] }));
  expect(error instanceof ValidationError).toBe(true);
  if (!(error instanceof ValidationError)) return;
  expect(error.status).toBe(422);
  expect(errorBody(error.code, error.message, error.details)).toEqual({
    error: {
      code: "VALIDATION_FAILED",
      message: "Données invalides",
      details: [
        { path: "title", code: "min", message: "au moins 3 caractères" },
        { path: "tags[2]", code: "max", message: "au plus 30 caractères" },
      ],
    },
  });
});

it("parse renvoie la valeur quand tout est valide", () => {
  expect(Journey.parse({ title: "Lisbonne", tags: [] })).toEqual({ title: "Lisbonne", tags: [] });
});