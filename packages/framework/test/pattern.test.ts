import { expect, test } from "vitest";
import { compilePattern, RouteError } from "../src/routing/pattern.ts";

test("compiles literals, parameters, suffixes and terminal rest", () => {
  expect(compilePattern("/")).toEqual([]);
  expect(compilePattern("//users/:id/")).toEqual([{ kind: "static", value: "users" }, { kind: "static", value: ":id" }]);
  expect(compilePattern("/users/{id}/{slug}.json")).toEqual([
    { kind: "static", value: "users" },
    { kind: "param", name: "id", suffix: "" },
    { kind: "param", name: "slug", suffix: ".json" },
  ]);
  expect(compilePattern("/files/{path*}")).toEqual([{ kind: "static", value: "files" }, { kind: "rest", name: "path" }]);
  expect(Object.isFrozen(compilePattern("/"))).toBe(true);
});

test.each(["", "/{}", "/{*}", "/{id", "/id}", "/{a}{b}", "/prefix{id}", "/{1id}", "/{id}/{id}", "/{x*}/suffix", "/{x*}.json"])("rejects malformed pattern %s with its full path", (path) => {
  expect(() => compilePattern(path)).toThrow(RouteError);
  try {
    compilePattern(path);
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(RouteError);
    if (error instanceof RouteError) {
      expect(error.path).toBe(path);
      expect(error.message).toContain(path);
      expect(error.name).toBe("RouteError");
    }
  }
});
