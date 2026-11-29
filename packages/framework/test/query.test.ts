import { expect, test } from "vitest";
import { queryParams } from "../src/http/query.ts";

test("get, getAll, has and toObject wrap URLSearchParams", () => {
  const q = queryParams("?email=a%40b.c&tag=x&tag=y&empty=");
  expect(q.get("email")).toBe("a@b.c");
  expect(q.get("missing")).toBeUndefined();
  expect(q.getAll("tag")).toEqual(["x", "y"]);
  expect(q.has("empty")).toBe(true);
  expect(q.has("nope")).toBe(false);
  expect(q.toObject()).toEqual({ email: "a@b.c", tag: "y", empty: "" });
});

test("int returns the fallback for absent, non-integer or blank values", () => {
  const q = queryParams("?page=3&bad=12abc&float=1.5&blank=&big=9007199254740993");
  expect(q.int("page", 1)).toBe(3);
  expect(q.int("bad", 1)).toBe(1);
  expect(q.int("float", 1)).toBe(1);
  expect(q.int("blank", 7)).toBe(7);
  expect(q.int("big", 2)).toBe(2);
  expect(q.int("absent", 9)).toBe(9);
});
