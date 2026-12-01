import { beforeEach, expect, test } from "vitest";
import { Route } from "../../src/routing/route.ts";
import { buildUrl } from "../../src/routing/url.ts";
import { resolve } from "../../src/routing/resolve.ts";
import { RouteError } from "../../src/routing/pattern.ts";
import { json } from "../../src/http/responses.ts";
import type { Controller } from "../../src/http/types.ts";

const controller: Controller = () => json({});

beforeEach(() => {
  Route.clear();
});

test("round-trip: generated URL resolves back to the same route and params", () => {
  Route.get("/journeys/{journeyId}", controller).name("journeys.show");
  Route.get("/files/{path*}", controller).name("files.show");
  Route.get("/search/{q}.json", controller).name("search");
  const table = Route.freeze({ defaultVersion: 1 });

  const url = buildUrl(table, "journeys.show", { journeyId: "a/b ?c" });
  expect(url).toBe("/v1/journeys/a%2Fb%20%3Fc");
  const found = resolve(table.tree, "GET", url);
  expect(found).toMatchObject({ kind: "found", params: { journeyId: "a/b ?c" } });

  const rest = buildUrl(table, "files.show", { path: "a b/c?d" });
  expect(rest).toBe("/v1/files/a%20b/c%3Fd");
  expect(resolve(table.tree, "GET", rest)).toMatchObject({
    kind: "found",
    params: { path: "a b/c?d" },
  });

  expect(buildUrl(table, "search", { q: "x y" })).toBe("/v1/search/x%20y.json");
});

test("missing, empty and unknown names raise explicit RouteError", () => {
  Route.get("/journeys/{journeyId}", controller).name("journeys.show");
  const table = Route.freeze({ defaultVersion: 1 });

  expect(() => buildUrl(table, "nope")).toThrow(RouteError);
  expect(() => buildUrl(table, "nope")).toThrow("Route inconnue");
  expect(() => buildUrl(table, "journeys.show")).toThrow(
    "Paramètre « journeyId » manquant",
  );
  expect(() => buildUrl(table, "journeys.show", { journeyId: "" })).toThrow(
    "Paramètre « journeyId » vide",
  );
});

test("numbers are accepted and extra values ignored", () => {
  Route.get("/users/{id}", controller).name("users.show");
  const table = Route.freeze({ defaultVersion: 1 });
  expect(buildUrl(table, "users.show", { id: 42, other: "x" })).toBe(
    "/v1/users/42",
  );
});
