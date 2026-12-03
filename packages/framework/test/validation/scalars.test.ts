import { describe, expect, it } from "vitest";
import { fail, schema, type Schema } from "../../src/validation/core.ts";
import { boolean, date, int, number, string } from "../../src/validation/scalars.ts";

const out = <T>(s: Schema<T>, input: unknown) => {
  const r = s.safeParse(input);
  return r.ok ? r.value : r.issues[0]?.code;
};

describe("core", () => {
  const positif = schema<number>((i, p) =>
    typeof i === "number" && i > 0 ? { ok: true, value: i } : fail(p, "type", "positif"),
  );

  it("fail, run et safeParse", () => {
    expect(fail("a", "min", "m")).toEqual({ ok: false, issues: [{ path: "a", code: "min", message: "m" }] });
    expect(positif.run(-1, "age")).toEqual(fail("age", "type", "positif"));
    expect(positif.safeParse(3)).toEqual({ ok: true, value: 3 });
  });

  it("parse renvoie la valeur ou lève une erreur", () => {
    expect(positif.parse(5)).toBe(5);
    expect(() => positif.parse(-1)).toThrow("Données invalides");
  });
});

it("string", () => {
  expect(out(string(), "abc")).toBe("abc");
  expect(out(string(), 1)).toBe("type");
  expect(out(string({ min: 3 }), "abc")).toBe("abc");
  expect(out(string({ min: 3 }), "ab")).toBe("min");
  expect(out(string({ max: 3 }), "abc")).toBe("abc");
  expect(out(string({ max: 3 }), "abcd")).toBe("max");
  expect(out(string({ pattern: /^a+$/ }), "aa")).toBe("aa");
  expect(out(string({ pattern: /^a+$/ }), "ab")).toBe("pattern");
  expect(() => string({ pattern: /a/g })).toThrow(TypeError);
});

describe.each([
  ["number", number],
  ["int", int],
])("%s", (_nom, make) => {
  it("règles communes", () => {
    expect(out(make(), 4)).toBe(4);
    expect(out(make(), -5)).toBe(-5);
    expect(out(make(), "12")).toBe("type");
    expect(out(make(), null)).toBe("type");
    expect(out(make({ coerce: true }), "12")).toBe(12);
    expect(out(make({ coerce: true }), 7)).toBe(7);
    expect(out(make({ coerce: true }), "  ")).toBe("type");
    expect(out(make({ coerce: true }), "abc")).toBe("type");
    expect(out(make({ positive: true }), 1)).toBe(1);
    expect(out(make({ positive: true }), 0)).toBe("positive");
    expect(out(make({ min: 5 }), 5)).toBe(5);
    expect(out(make({ min: 5 }), 4)).toBe("min");
    expect(out(make({ max: 5 }), 5)).toBe(5);
    expect(out(make({ max: 5 }), 6)).toBe("max");
  });
});

it("number : décimaux, NaN et infini", () => {
  expect(out(number(), 1.5)).toBe(1.5);
  expect(out(number(), Number.NaN)).toBe("type");
  expect(out(number(), Number.POSITIVE_INFINITY)).toBe("type");
});

it("int : refuse décimaux, NaN et entiers hors plage sûre", () => {
  expect(out(int(), 1.5)).toBe("type");
  expect(out(int(), Number.NaN)).toBe("type");
  expect(out(int(), Number.MAX_SAFE_INTEGER + 1)).toBe("type");
});

it("boolean", () => {
  expect(out(boolean(), true)).toBe(true);
  expect(out(boolean(), false)).toBe(false);
  expect(out(boolean(), "true")).toBe("type");
  expect(out(boolean({ coerce: true }), "true")).toBe(true);
  expect(out(boolean({ coerce: true }), " false ")).toBe(false);
  expect(out(boolean({ coerce: true }), "oui")).toBe("type");
  expect(out(boolean({ coerce: true }), true)).toBe(true);
  expect(out(boolean({ coerce: true }), 1)).toBe("type");
});

it("date", () => {
  const d = new Date("2026-11-29T10:00:00Z");
  expect(out(date(), d)).toBe(d);
  expect(out(date(), new Date("x"))).toBe("type");
  expect(out(date(), "2026-11-29")).toBe("type");
  expect(out(date({ coerce: true }), "2026-11-29T10:00:00Z")).toEqual(d);
  expect(out(date({ coerce: true }), "pas une date")).toBe("type");
  expect(out(date({ coerce: true }), "  ")).toBe("type");
  expect(out(date({ coerce: true }), 12)).toBe("type");
});