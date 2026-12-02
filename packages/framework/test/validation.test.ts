import { expect, test } from "vitest";
import { fail, schema } from "../src/validation/core.ts";
import { boolean, date, int, number, string } from "../src/validation/scalars.ts";

test("schema preserves paths and exposes throwing and non-throwing parsing", () => {
  const value = schema((input: unknown, path: string) =>
    typeof input === "string" ? { ok: true, value: input } : fail(path, "type", "string required"),
  );
  expect(value.parse("ok")).toBe("ok");
  expect(value.safeParse("ok")).toEqual({ ok: true, value: "ok" });
  expect(value.run(0, "profile.name")).toEqual({ ok: false, issues: [{ path: "profile.name", code: "type", message: "string required" }] });
  expect(() => value.parse(0)).toThrow("Données invalides");
});

test("string validates type, boundaries and patterns", () => {
  expect(string().parse("abc")).toBe("abc");
  expect(string().safeParse(1).ok).toBe(false);
  const bounded = string({ min: 2, max: 3 });
  for (const input of ["ab", "abc"]) expect(bounded.safeParse(input).ok).toBe(true);
  for (const input of ["a", "abcd"]) expect(bounded.safeParse(input).ok).toBe(false);
  expect(string({ pattern: /^a$/ }).safeParse("a").ok).toBe(true);
  expect(string({ pattern: /^a$/ }).safeParse("b").ok).toBe(false);
  expect(() => string({ pattern: /a/g })).toThrow(TypeError);
});

for (const [name, factory] of [["number", number], ["int", int]] as const) {
  test(`${name} validates bounds, positivity and explicit coercion`, () => {
    expect(factory().parse(2)).toBe(2);
    for (const input of ["2", null, NaN, Infinity]) expect(factory().safeParse(input).ok).toBe(false);
    expect(factory({ positive: true }).safeParse(0).ok).toBe(false);
    expect(factory({ positive: true }).parse(1)).toBe(1);
    expect(factory({ min: 1, max: 3 }).parse(1)).toBe(1);
    expect(factory({ min: 1, max: 3 }).parse(3)).toBe(3);
    expect(factory({ min: 1 }).safeParse(0).ok).toBe(false);
    expect(factory({ max: 3 }).safeParse(4).ok).toBe(false);
    expect(factory({ coerce: true }).parse("2")).toBe(2);
    expect(factory({ coerce: true }).parse(2)).toBe(2);
    for (const input of ["", " ", "invalid"]) expect(factory({ coerce: true }).safeParse(input).ok).toBe(false);
  });
}

test("number permits fractions while int requires safe integers", () => {
  expect(number().parse(1.5)).toBe(1.5);
  expect(int().safeParse(1.5).ok).toBe(false);
  expect(int().safeParse(Number.MAX_SAFE_INTEGER + 1).ok).toBe(false);
});

test("boolean only coerces explicit true and false strings", () => {
  expect(boolean().parse(true)).toBe(true);
  expect(boolean().parse(false)).toBe(false);
  expect(boolean().safeParse("true").ok).toBe(false);
  expect(boolean({ coerce: true }).parse(" true ")).toBe(true);
  expect(boolean({ coerce: true }).parse(" false ")).toBe(false);
  expect(boolean({ coerce: true }).parse(false)).toBe(false);
  expect(boolean({ coerce: true }).safeParse("yes").ok).toBe(false);
});

test("date validates instances and opt-in string coercion", () => {
  const valid = new Date("2026-01-01");
  expect(date().parse(valid)).toBe(valid);
  expect(date().safeParse("2026-01-01").ok).toBe(false);
  expect(date().safeParse(new Date(NaN)).ok).toBe(false);
  expect(date({ coerce: true }).parse("2026-01-01")).toEqual(valid);
  expect(date({ coerce: true }).parse(valid)).toBe(valid);
  for (const input of ["", " ", "invalid", null]) expect(date({ coerce: true }).safeParse(input).ok).toBe(false);
});
