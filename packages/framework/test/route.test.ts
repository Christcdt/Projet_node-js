import { beforeEach, expect, test } from "vitest";
import { Route } from "../src/routing/route.ts";
import { resolve } from "../src/routing/resolve.ts";
import { RouteError } from "../src/routing/pattern.ts";
import { json } from "../src/http/responses.ts";
import type { Context, Controller } from "../src/http/types.ts";
import { compose } from "../src/middleware/compose.ts";
import type { Middleware } from "../src/middleware/compose.ts";

const controller: Controller = () => json({});
const contextStub = {} as Context;
const freeze = () => Route.freeze({ defaultVersion: 1 });

beforeEach(() => {
  Route.clear();
});

test("registers routes fluently and freeze exposes them in the table", () => {
  Route.get("/journeys", controller).name("journeys.index");
  Route.post("/journeys/{journeyId}/steps", controller);
  Route.delete("/journeys/{journeyId}", controller);
  Route.put("/profile", controller);
  Route.patch("/profile", controller);
  Route.head("/ping", controller);
  Route.options("/ping", controller);

  const table = freeze();
  expect(table.routes).toHaveLength(7);
  expect(table.routes[0]).toMatchObject({
    method: "GET",
    path: "/v1/journeys",
    name: "journeys.index",
    version: 1,
    middleware: [],
  });
  expect(table.byName.get("journeys.index")?.path).toBe("/v1/journeys");
  expect(resolve(table.tree, "GET", "/v1/journeys").kind).toBe("found");
  expect(resolve(table.tree, "DELETE", "/v1/journeys/42")).toMatchObject({
    kind: "found",
    params: { journeyId: "42" },
  });
});

test("clear empties drafts and the group stack so freeze returns an empty table", () => {
  expect(() =>
    Route.group({ prefix: "/journeys" }, () => {
      Route.get("/", controller).name("index");
      throw new Error("boom");
    }),
  ).toThrow("boom");
  Route.get("/journeys", controller);
  Route.clear();
  const table = freeze();
  expect(table.routes).toEqual([]);
  expect(table.byName.size).toBe(0);
  expect(resolve(table.tree, "GET", "/v1/journeys").kind).toBe("not-found");
});

test("a failed group unwinds its prefix for following routes", () => {
  expect(() =>
    Route.group({ prefix: "/broken" }, () => {
      throw new Error("boom");
    }),
  ).toThrow("boom");
  Route.get("/after", controller);
  expect(freeze().routes[0]?.path).toBe("/v1/after");
});

test("nested groups concatenate prefixes, middleware order and name prefixes", async () => {
  const order: string[] = [];
  const mw =
    (label: string): Middleware =>
    async (ctx, next) => {
      order.push(label);
      return next();
    };
  const spy: Controller = () => json({});

  Route.group(
    { prefix: "/journeys/{journeyId}", as: "journeys.", middleware: [mw("outer")] },
    () => {
      Route.group(
        { prefix: "/steps", as: "steps.", middleware: [mw("inner")] },
        () => {
          Route.group({ prefix: "/{stepId}" }, () => {
            Route.post("/", spy, { middleware: [mw("route")] }).name("store");
          });
          Route.patch("/{stepId}/position", spy).name("move");
        },
      );
    },
  );

  const table = freeze();
  const store = table.byName.get("journeys.steps.store");
  expect(store?.path).toBe("/v1/journeys/{journeyId}/steps/{stepId}");
  expect(table.byName.get("journeys.steps.move")?.path).toBe(
    "/v1/journeys/{journeyId}/steps/{stepId}/position",
  );

  const found = resolve(table.tree, "POST", "/v1/journeys/7/steps/3");
  expect(found.kind).toBe("found");
  if (found.kind !== "found") return;
  const route = found.route.handler;
  expect(route.controller).toBe(spy);
  await compose(route.middleware, route.controller)(contextStub);
  expect(order).toEqual(["outer", "inner", "route"]);
});

test("duplicate route names are rejected at freeze time, not at declaration", () => {
  Route.get("/a", controller).name("same");
  Route.get("/b", controller).name("same");
  expect(() => freeze()).toThrow(RouteError);
  expect(() => freeze()).toThrow("Nom de route dupliqué « same »");
});

test("unnamed routes never collide and groups without options keep paths clean", () => {
  Route.get("/a", controller);
  Route.get("/b2", controller).name("a.other");
  Route.group({}, () => {
    Route.get("/b", controller).name("b");
  });
  const table = freeze();
  expect(table.byName.has("undefined")).toBe(false);
  expect(table.byName.get("b")?.path).toBe("/v1/b");
  expect(resolve(table.tree, "GET", "/v1/a").kind).toBe("found");
});

test("double slashes and trailing slashes are normalized at build time", () => {
  Route.group({ prefix: "/journeys/" }, () => {
    Route.get("//{id}//", controller).name("show");
  });
  const table = freeze();
  expect(table.byName.get("show")?.path).toBe("/v1/journeys/{id}");
  Route.get("/", controller, { version: false });
  const again = freeze();
  expect(again.routes.some((r) => r.path === "/")).toBe(true);
});
