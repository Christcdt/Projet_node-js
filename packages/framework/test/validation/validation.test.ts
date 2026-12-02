import { describe, expect, it } from "vitest";
import { HttpError } from "../../src/http/errors.ts";
import { fail, schema } from "../../src/validation/core.ts";
import { boolean, date, int, number, string } from "../../src/validation/scalars.ts";

describe("schema", () => {
  it("transmet la valeur et le chemin au validateur", () => {
    const valueSchema = schema((input, path) => ({ ok: true as const, value: `${path}:${String(input)}` }));

    expect(valueSchema.run(42, "id")).toEqual({ ok: true, value: "id:42" });
  });

  it("utilise un chemin vide dans safeParse et parse", () => {
    const valueSchema = schema((input, path) => ({ ok: true as const, value: `${path}:${String(input)}` }));

    expect(valueSchema.safeParse("ok")).toEqual({ ok: true, value: ":ok" });
    expect(valueSchema.parse("ok")).toBe(":ok");
  });

  it("lance une HttpError structurée lorsque parse échoue", () => {
    const invalidSchema = schema(() => fail("name", "type", "doit être une chaîne"));

    expect(invalidSchema.safeParse(null)).toEqual({
      ok: false,
      issues: [{ path: "name", code: "type", message: "doit être une chaîne" }],
    });
    let thrown: unknown;
    try {
      invalidSchema.parse(null);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(HttpError);
    expect(thrown).toMatchObject({
      status: 422,
      code: "VALIDATION_FAILED",
      message: "Données invalides",
      details: [{ path: "name", code: "type", message: "doit être une chaîne" }],
    });
  });
});

describe("string", () => {
  it("valide une chaîne sans règle", () => {
    expect(string().safeParse("texte")).toEqual({ ok: true, value: "texte" });
  });

  it("rejette une valeur qui n’est pas une chaîne", () => {
    expect(string().safeParse(1)).toMatchObject({ ok: false, issues: [{ code: "type" }] });
  });

  it("applique les longueurs minimale et maximale", () => {
    expect(string({ min: 3 }).safeParse("ab")).toMatchObject({ ok: false, issues: [{ code: "min" }] });
    expect(string({ min: 2 }).safeParse("ab")).toEqual({ ok: true, value: "ab" });
    expect(string({ max: 2 }).safeParse("abc")).toMatchObject({ ok: false, issues: [{ code: "max" }] });
    expect(string({ max: 3 }).safeParse("abc")).toEqual({ ok: true, value: "abc" });
  });

  it("applique le motif et refuse un motif global", () => {
    expect(string({ pattern: /^a/ }).safeParse("abc")).toEqual({ ok: true, value: "abc" });
    expect(string({ pattern: /^a/ }).safeParse("xyz")).toMatchObject({ ok: false, issues: [{ code: "pattern" }] });
    expect(() => string({ pattern: /a/g })).toThrow(TypeError);
  });
});

describe("number", () => {
  it("accepte les nombres finis et rejette les autres valeurs", () => {
    expect(number().safeParse(2.5)).toEqual({ ok: true, value: 2.5 });
    expect(number().safeParse("2")).toMatchObject({ ok: false, issues: [{ code: "type" }] });
    expect(number({ coerce: true }).safeParse("invalide")).toMatchObject({ ok: false, issues: [{ code: "type" }] });
    expect(number().safeParse(Number.POSITIVE_INFINITY)).toMatchObject({ ok: false, issues: [{ code: "type" }] });
  });

  it("peut convertir les chaînes numériques non vides", () => {
    expect(number({ coerce: true }).safeParse(" 2 ")).toEqual({ ok: true, value: 2 });
    expect(number({ coerce: true }).safeParse(" ")).toMatchObject({ ok: false, issues: [{ code: "type" }] });
    expect(number({ coerce: true }).safeParse(2)).toEqual({ ok: true, value: 2 });
  });

  it("applique les règles positive, min et max", () => {
    expect(number({ positive: true }).safeParse(0)).toMatchObject({ ok: false, issues: [{ code: "positive" }] });
    expect(number({ positive: true }).safeParse(1)).toEqual({ ok: true, value: 1 });
    expect(number({ min: 3 }).safeParse(2)).toMatchObject({ ok: false, issues: [{ code: "min" }] });
    expect(number({ min: 2 }).safeParse(2)).toEqual({ ok: true, value: 2 });
    expect(number({ max: 1 }).safeParse(2)).toMatchObject({ ok: false, issues: [{ code: "max" }] });
    expect(number({ max: 2 }).safeParse(2)).toEqual({ ok: true, value: 2 });
  });
});

describe("int", () => {
  it("valide les entiers sûrs et rejette les valeurs invalides", () => {
    expect(int().safeParse(2)).toEqual({ ok: true, value: 2 });
    expect(int().safeParse(2.5)).toMatchObject({ ok: false, issues: [{ code: "type" }] });
    expect(int().safeParse(Number.MAX_SAFE_INTEGER + 1)).toMatchObject({ ok: false, issues: [{ code: "type" }] });
    expect(int().safeParse("2")).toMatchObject({ ok: false, issues: [{ code: "type" }] });
  });

  it("convertit les chaînes numériques et applique ses limites", () => {
    expect(int({ coerce: true }).safeParse("2")).toEqual({ ok: true, value: 2 });
    expect(int({ positive: true }).safeParse(0)).toMatchObject({ ok: false, issues: [{ code: "positive" }] });
    expect(int({ positive: true }).safeParse(1)).toEqual({ ok: true, value: 1 });
    expect(int({ min: 3 }).safeParse(2)).toMatchObject({ ok: false, issues: [{ code: "min" }] });
    expect(int({ min: 2 }).safeParse(2)).toEqual({ ok: true, value: 2 });
    expect(int({ max: 1 }).safeParse(2)).toMatchObject({ ok: false, issues: [{ code: "max" }] });
    expect(int({ max: 2 }).safeParse(2)).toEqual({ ok: true, value: 2 });
  });
});

describe("boolean", () => {
  it("valide les booléens et rejette les autres valeurs", () => {
    expect(boolean().safeParse(true)).toEqual({ ok: true, value: true });
    expect(boolean().safeParse("true")).toMatchObject({ ok: false, issues: [{ code: "type" }] });
    expect(boolean({ coerce: true }).safeParse(true)).toEqual({ ok: true, value: true });
  });

  it("convertit les chaînes true et false, après suppression des espaces", () => {
    expect(boolean({ coerce: true }).safeParse(" true ")).toEqual({ ok: true, value: true });
    expect(boolean({ coerce: true }).safeParse("false")).toEqual({ ok: true, value: false });
    expect(boolean({ coerce: true }).safeParse("yes")).toMatchObject({ ok: false, issues: [{ code: "type" }] });
  });
});

describe("date", () => {
  it("valide les objets Date et rejette les dates invalides", () => {
    expect(date().safeParse(new Date("2026-01-01"))).toMatchObject({ ok: true });
    expect(date().safeParse(new Date(Number.NaN))).toMatchObject({ ok: false, issues: [{ code: "type" }] });
    expect(date().safeParse("2026-01-01")).toMatchObject({ ok: false, issues: [{ code: "type" }] });
  });

  it("convertit les chaînes non vides et rejette les entrées invalides", () => {
    expect(date({ coerce: true }).safeParse("2026-01-01")).toMatchObject({ ok: true });
    expect(date({ coerce: true }).safeParse(" ")).toMatchObject({ ok: false, issues: [{ code: "type" }] });
    expect(date({ coerce: true }).safeParse("pas une date")).toMatchObject({ ok: false, issues: [{ code: "type" }] });
    expect(date({ coerce: true }).safeParse(1)).toMatchObject({ ok: false, issues: [{ code: "type" }] });
  });
});
