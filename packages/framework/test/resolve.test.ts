import { expect, test, vi } from "vitest";
import { createRouteTree, insertRoute } from "../src/routing/tree.ts";
import type { RouteDefinition } from "../src/routing/tree.ts";
import { resolve, splitPath } from "../src/routing/resolve.ts";
import { RouteError } from "../src/routing/pattern.ts";

const route = (path: string, method: RouteDefinition<string>["method"] = "GET"): RouteDefinition<string> => ({ path, method, handler: `${method} ${path}` });

test("empty tree and path splitting", () => {
  expect(splitPath("//a/b/")).toEqual(["a", "b"]);
  expect(resolve(createRouteTree(), "GET", "/")).toEqual({ kind: "not-found" });
  expect(resolve(createRouteTree([route("/")]), "GET", "/").kind).toBe("found");
});

test.each([false, true])("static and suffix priority is independent of insertion order (%s)", (reverse) => {
  const definitions = [route("/a/{id}"), route("/a/{id}.json"), route("/a/search")];
  const tree = createRouteTree(reverse ? definitions.toReversed() : definitions);
  expect(resolve(tree, "GET", "/a/search")).toMatchObject({ kind: "found", route: { path: "/a/search" }, params: {} });
  expect(resolve(tree, "GET", "/a/name.json")).toMatchObject({ kind: "found", route: { path: "/a/{id}.json" }, params: { id: "name" } });
  expect(resolve(tree, "GET", "/a/a%2Fb")).toMatchObject({ kind: "found", params: { id: "a/b" } });
  expect(resolve(tree, "GET", "/a/.json")).toMatchObject({ kind: "found", params: { id: ".json" } });
});

test("backtracks without leaking params and decodes terminal paths", () => {
  const tree = createRouteTree([
    route("/a/static/deeper"), route("/a/{id}/other"), route("/a/{id}.json/end"), route("/a/{path*}"),
    route("/a/{path*}", "POST"),
  ]);
  expect(resolve(tree, "GET", "/a/static/other")).toMatchObject({ kind: "found", params: { id: "static" } });
  expect(resolve(tree, "GET", "/a/a.json/missing")).toMatchObject({ kind: "found", params: { path: "a.json/missing" } });
  expect(resolve(tree, "GET", "/a/a%20b/c%2Fd")).toMatchObject({ kind: "found", params: { path: "a b/c/d" } });
  expect(resolve(tree, "GET", "/a")).toEqual({ kind: "not-found" });
  expect(resolve(tree, "GET", "/missing")).toEqual({ kind: "not-found" });
  expect(resolve(tree, "GET", "/a/%ZZ").kind).toBe("bad-request");
  expect(resolve(createRouteTree([route("/a/{path*}")]), "GET", "/a/%ZZ/b").kind).toBe("bad-request");
});

test("HEAD fallback, explicit HEAD and sorted Allow", () => {
  const tree = createRouteTree([route("/a"), route("/a", "PATCH"), route("/b", "POST"), route("/c"), route("/c", "HEAD")]);
  expect(resolve(tree, "HEAD", "/a")).toMatchObject({ kind: "found", route: { method: "GET" } });
  expect(resolve(tree, "HEAD", "/c")).toMatchObject({ kind: "found", route: { method: "HEAD" } });
  expect(resolve(tree, "DELETE", "/a")).toEqual({ kind: "method-not-allowed", allow: ["GET", "HEAD", "PATCH"] });
  expect(resolve(tree, "HEAD", "/b")).toEqual({ kind: "method-not-allowed", allow: ["POST"] });
});

test("rejects duplicate and incompatible route definitions", () => {
  const tree = createRouteTree([route("/a/{id}"), route("/files/{path*}")]);
  expect(() => insertRoute(tree, route("/a/{id}"))).toThrow(RouteError);
  expect(() => insertRoute(tree, route("/a/{other}", "POST"))).toThrow("Paramètres incompatibles");
  expect(() => insertRoute(tree, route("/files/{other*}", "POST"))).toThrow("Fins de chemin incompatibles");
  insertRoute(tree, route("/a/{id}", "POST"));
  expect(resolve(tree, "POST", "/a/1").kind).toBe("found");
});

test("propagates unexpected internal errors rather than converting them to 400", () => {
  const tree = createRouteTree();
  const error = new Error("unexpected");
  vi.spyOn(tree.statics, "get").mockImplementation(() => { throw error; });
  expect(() => resolve(tree, "GET", "/a")).toThrow(error);
});
