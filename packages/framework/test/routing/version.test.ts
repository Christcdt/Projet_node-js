import { beforeEach, expect, test } from "vitest";
import { Route } from "../../src/routing/route.ts";
import { buildUrl } from "../../src/routing/url.ts";
import { resolve } from "../../src/routing/resolve.ts";
import { json } from "../../src/http/responses.ts";
import type { Controller } from "../../src/http/types.ts";

const controller: Controller = () => json({});

beforeEach(() => {
  Route.clear();
});

test("default version prefixes paths and coexists with explicit versions", () => {
  Route.get("/journeys", controller).name("journeys.index");
  Route.group({ version: 2, as: "v2." }, () => {
    Route.get("/journeys", controller).name("journeys.index");
  });
  Route.get("/health", controller, { version: false }).name("health");

  const table = Route.freeze({ defaultVersion: 1 });
  const v1 = table.byName.get("journeys.index");
  const v2 = table.byName.get("v2.journeys.index");
  const health = table.byName.get("health");

  expect(v1).toMatchObject({ path: "/v1/journeys", version: 1 });
  expect(v2).toMatchObject({ path: "/v2/journeys", version: 2 });
  expect(health).toMatchObject({ path: "/health", version: false });

  expect(resolve(table.tree, "GET", "/v1/journeys").kind).toBe("found");
  expect(resolve(table.tree, "GET", "/v2/journeys").kind).toBe("found");
  expect(resolve(table.tree, "GET", "/journeys").kind).toBe("not-found");
  expect(resolve(table.tree, "GET", "/health").kind).toBe("found");

  expect(buildUrl(table, "v2.journeys.index")).toBe("/v2/journeys");
  expect(buildUrl(table, "health")).toBe("/health");
});

test("the innermost version wins: route, then group, then default", () => {
  Route.group({ version: 2 }, () => {
    Route.group({ version: 3 }, () => {
      Route.get("/a", controller).name("a");
      Route.get("/b", controller, { version: 4 }).name("b");
    });
    Route.get("/c", controller).name("c");
  });
  Route.get("/d", controller).name("d");

  const table = Route.freeze({ defaultVersion: 1 });
  expect(table.byName.get("a")?.path).toBe("/v3/a");
  expect(table.byName.get("b")?.path).toBe("/v4/b");
  expect(table.byName.get("c")?.path).toBe("/v2/c");
  expect(table.byName.get("d")?.path).toBe("/v1/d");
});

test("a group can disable versioning for its routes", () => {
  Route.group({ version: false }, () => {
    Route.get("/health", controller).name("health");
  });

  const table = Route.freeze({ defaultVersion: 2 });
  expect(table.byName.get("health")).toMatchObject({
    path: "/health",
    version: false,
  });
  expect(buildUrl(table, "health")).toBe("/health");
  expect(resolve(table.tree, "GET", "/health").kind).toBe("found");
});

test("changing defaultVersion in config moves unversioned routes", () => {
  Route.get("/journeys", controller).name("journeys.index");
  const table = Route.freeze({ defaultVersion: 2 });
  expect(table.byName.get("journeys.index")?.path).toBe("/v2/journeys");
  expect(resolve(table.tree, "GET", "/v2/journeys").kind).toBe("found");
});
