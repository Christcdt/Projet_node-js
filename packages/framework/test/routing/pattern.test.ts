import { expect, test } from "vitest";
import { compilePattern, RouteError } from "../../src/routing/pattern.ts";

test("compiles static segments and ignores empty path segments", () => {
  expect(compilePattern("//users/:id/")).toEqual([
    { kind: "static", value: "users" },
    { kind: "static", value: ":id" },
  ]);
});

test("compiles a named parameter", () => {
  expect(compilePattern("/users/{id}")).toEqual([
    { kind: "static", value: "users" },
    { kind: "param", name: "id", suffix: "" },
  ]);
});

test("compiles a parameter with a literal suffix", () => {
  expect(compilePattern("/users/{slug}.json")).toEqual([
    { kind: "static", value: "users" },
    { kind: "param", name: "slug", suffix: ".json" },
  ]);
});

test("compiles the journey JSON route pattern", () => {
  expect(compilePattern("/journeys/{journeyId}.json")).toEqual([
    { kind: "static", value: "journeys" },
    { kind: "param", name: "journeyId", suffix: ".json" },
  ]);
});

test("compiles a rest parameter at the end of the path", () => {
  expect(compilePattern("/files/{path*}")).toEqual([
    { kind: "static", value: "files" },
    { kind: "rest", name: "path" },
  ]);
});

test("compiles the root and returns a frozen segment list", () => {
  expect(compilePattern("/")).toEqual([]);
  expect(Object.isFrozen(compilePattern("/"))).toBe(true);
});

test.each([
  { path: "", message: "Chemin vide" },
  { path: "/{}", message: "Nom de paramètre vide" },
  { path: "/{*}", message: "Nom de paramètre vide" },
  { path: "/{id", message: "Accolade non fermée" },
  { path: "/{a}{b", message: "Accolade non fermée" },
  { path: "/id}", message: "Accolade fermante sans ouverture" },
  { path: "/{a}}", message: "Accolade fermante sans ouverture" },
  { path: "/{1id}", message: "Motif invalide" },
  { path: "/prefix{id}", message: "Motif invalide" },
  { path: "/{id}/{id}", message: "Paramètre {id} dupliqué" },
  { path: "/{x*}/suffix", message: "{x*} doit terminer le chemin" },
  { path: "/{x*}.json", message: "{x*} doit terminer le chemin" },
])("rejects $path with an explicit RouteError", ({ path, message }) => {
  try {
    compilePattern(path);
    throw new Error(`Expected ${path} to be rejected`);
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(RouteError);
    if (error instanceof RouteError) {
      expect(error.path).toBe(path);
      expect(error.message).toContain(message);
      expect(error.message).toContain(path);
      expect(error.name).toBe("RouteError");
    }
  }
});
