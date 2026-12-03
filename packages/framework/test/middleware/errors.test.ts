import { describe, expect, it, vi } from "vitest";
import { compose, errorBody, errors, HttpError, json } from "../../src/index.ts";
import { QueryError } from "../../src/query/table.ts";
import { fail, schema } from "../../src/validation/core.ts";
import type { Context, Middleware } from "../../src/index.ts";

const fakeContext = (env: Context["config"]["env"] = "test"): Context =>
  ({ config: { env } }) as Context;

const responseData = (response: Awaited<ReturnType<ReturnType<typeof compose>>>) => {
  if (response.body.kind !== "data") throw new Error("La réponse devrait être JSON");
  return response.body.data;
};

describe("errors", () => {
  it("construit un corps d’erreur avec un tableau de détails par défaut", () => {
    expect(errorBody("NOT_FOUND", "Introuvable")).toEqual({
      error: { code: "NOT_FOUND", message: "Introuvable", details: [] },
    });
  });

  it("convertit HttpError en réponse avec son statut, ses détails et ses en-têtes", async () => {
    const details = [{ path: "name", code: "required", message: "Champ requis" }];
    const thrown = new HttpError(422, "INVALID_INPUT", "Entrée invalide", details, {
      "x-request-id": "abc",
    });
    const report = vi.fn();
    const handler = compose(
      [errors(report)],
      () => {
        throw thrown;
      },
    );

    const response = await handler(fakeContext());

    expect(response.status).toBe(422);
    expect(response.headers).toEqual({ "x-request-id": "abc" });
    expect(responseData(response)).toEqual({
      error: { code: "INVALID_INPUT", message: "Entrée invalide", details },
    });
    expect(report).not.toHaveBeenCalled();
  });

  it("renvoie les erreurs de validation dans le format unique", async () => {
    const invalidSchema = schema(() => fail("name", "type", "doit être une chaîne"));
    const handler = compose(
      [errors(vi.fn())],
      () => invalidSchema.parse(null),
    );

    const response = await handler(fakeContext());

    expect(response.status).toBe(422);
    expect(responseData(response)).toEqual({
      error: {
        code: "VALIDATION_FAILED",
        message: "Données invalides",
        details: [{ path: "name", code: "type", message: "doit être une chaîne" }],
      },
    });
  });

  it("convertit Error en réponse standard et journalise l’erreur", async () => {
    const thrown = new Error("échec du contrôleur");
    const report = vi.fn();
    const handler = compose(
      [errors(report)],
      () => {
        throw thrown;
      },
    );

    const response = await handler(fakeContext("development"));

    expect(response.status).toBe(500);
    expect(responseData(response)).toEqual({
      error: { code: "INTERNAL_ERROR", message: "échec du contrôleur", details: [] },
    });
    expect(report).toHaveBeenCalledWith(thrown);
  });

  it("convertit les valeurs levées non Error en message en développement", async () => {
    const report = vi.fn();
    const handler = compose(
      [errors(report)],
      () => {
        throw "erreur non typée";
      },
    );

    const response = await handler(fakeContext("test"));

    expect(response.status).toBe(500);
    expect(responseData(response)).toEqual({
      error: { code: "INTERNAL_ERROR", message: "erreur non typée", details: [] },
    });
    expect(report).toHaveBeenCalledWith("erreur non typée");
  });

  it("masque les erreurs internes en production tout en les journalisant", async () => {
    const thrown = new Error('42P01: relation "private_users" does not exist');
    const report = vi.fn();
    const handler = compose(
      [errors(report)],
      () => {
        throw thrown;
      },
    );

    const response = await handler(fakeContext("production"));

    expect(response.status).toBe(500);
    expect(responseData(response)).toEqual({
      error: { code: "INTERNAL_ERROR", message: "Erreur interne", details: [] },
    });
    expect(JSON.stringify(responseData(response))).not.toContain("42P01");
    expect(JSON.stringify(responseData(response))).not.toContain("private_users");
    expect(report).toHaveBeenCalledWith(thrown);
  });

  it("ne renvoie pas la cause du pilote SQL au client en développement", async () => {
    const driverError = new Error('42P01: relation "private_users" does not exist');
    const thrown = new QueryError("Erreur d'exécution SQL", { cause: driverError });
    const report = vi.fn();
    const handler = compose(
      [errors(report)],
      () => {
        throw thrown;
      },
    );

    const response = await handler(fakeContext("development"));
    const body = responseData(response);

    expect(response.status).toBe(500);
    expect(body).toEqual({
      error: { code: "INTERNAL_ERROR", message: "Erreur d'exécution SQL", details: [] },
    });
    expect(JSON.stringify(body)).not.toContain("42P01");
    expect(JSON.stringify(body)).not.toContain("private_users");
    expect(report).toHaveBeenCalledWith(thrown);
  });

  it("rattrape un rejet lancé par un middleware après await next()", async () => {
    const report = vi.fn();
    const throwAfterNext: Middleware = async (_ctx, next) => {
      await next();
      throw new Error("échec après next");
    };
    const handler = compose(
      [errors(report), throwAfterNext],
      () => json({ ok: true }),
    );

    const response = await handler(fakeContext());

    expect(response.status).toBe(500);
    expect(responseData(response)).toEqual({
      error: { code: "INTERNAL_ERROR", message: "échec après next", details: [] },
    });
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ message: "échec après next" }));
  });
});
