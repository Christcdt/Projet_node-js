import type { Controller, HttpMethod } from "../http/types.ts";
import type { Middleware } from "../middleware/compose.ts";
import { upload as uploadMiddleware } from "../middleware/upload.ts";
import type { UploadOptions } from "../middleware/upload.ts";
import { compilePattern, RouteError } from "./pattern.ts";
import type { Segment } from "./pattern.ts";
import { createRouteTree } from "./tree.ts";
import type { RouteNode } from "./tree.ts";
import type { Schema } from "../validation/core.ts";

export type RouteOptions = Readonly<{
  middleware?: readonly Middleware[];
  version?: number | false;
  upload?: UploadOptions;
}>;

export type GroupOptions = Readonly<{
  prefix?: string;
  as?: string;
  middleware?: readonly Middleware[];
  version?: number | false;
}>;

export type BuiltRoute = Readonly<{
  method: HttpMethod;
  path: string;
  name: string | undefined;
  version: number | false;
  segments: readonly Segment[];
  middleware: readonly Middleware[];
  controller: Controller;
}>;

export type RouteTable = Readonly<{
  routes: readonly BuiltRoute[];
  tree: RouteNode<BuiltRoute>;
  byName: ReadonlyMap<string, BuiltRoute>;
}>;

type RouteDraft = {
  method: HttpMethod;
  path: string;
  controller: Controller;
  opts: RouteOptions;
  validateBody: ((body: unknown) => unknown) | undefined;
  groups: readonly GroupOptions[];
  name: string | undefined;
};

type RouteBuilder = Readonly<{
  name(n: string): RouteBuilder;
}>;

let drafts: RouteDraft[] = [];
let groups: GroupOptions[] = [];

function add(
  method: HttpMethod,
  path: string,
  controller: Controller,
  opts: RouteOptions = {},
  validateBody?: (body: unknown) => unknown,
): RouteBuilder {
  const draft: RouteDraft = {
    method,
    path,
    controller,
    opts,
    validateBody,
    groups: [...groups],
    name: undefined,
  };
  drafts.push(draft);
  const builder: RouteBuilder = {
    name(n: string) {
      draft.name = n;
      return builder;
    },
  };
  return builder;
}

function group(opts: GroupOptions, declare: () => void): void {
  groups.push(opts);
  try {
    declare();
  } finally {
    groups.pop();
  }
}

function normalize(path: string): string {
  const collapsed = path.replace(/\/{2,}/g, "/").replace(/\/$/, "");
  return collapsed === "" ? "/" : collapsed;
}

function buildTable(
  pending: readonly RouteDraft[],
  opts: { defaultVersion: number },
): RouteTable {
  const byName = new Map<string, BuiltRoute>();
  const routes = pending.map((draft) => {
    const path = normalize(
      draft.groups.map((g) => g.prefix ?? "").join("") + draft.path,
    );
    const name =
      draft.name === undefined
        ? undefined
        : draft.groups.map((g) => g.as ?? "").join("") + draft.name;
    const version =
      draft.opts.version ??
      [...draft.groups]
        .reverse()
        .find((g) => g.version !== undefined)?.version ??
      opts.defaultVersion;
    const fullPath = version === false ? path : `/v${version}${path}`;
    const built: BuiltRoute = {
      method: draft.method,
      path: fullPath,
      name,
      version,
      segments: compilePattern(fullPath),
      middleware: [
        ...draft.groups.flatMap((g) => g.middleware ?? []),
        ...(draft.opts.upload === undefined
          ? []
          : [uploadMiddleware(draft.opts.upload, draft.validateBody)]),
        ...(draft.opts.middleware ?? []),
      ],
      controller: draft.controller,
    };
    if (name !== undefined) {
      const existing = byName.get(name);
      if (existing) {
        throw new RouteError(
          path,
          `Nom de route dupliqué « ${name} » (${existing.method} ${existing.path})`,
        );
      }
      byName.set(name, built);
    }
    return built;
  });

  const tree = createRouteTree<BuiltRoute>(
    routes.map((route) => ({
      method: route.method,
      path: route.path,
      handler: route,
    })),
  );

  return { routes, tree, byName };
}

type Params = Readonly<Record<string, string>>;
type BodyMethod = "POST" | "PUT" | "PATCH";
type BodyOptions<B> = RouteOptions & Readonly<{ body: Schema<B> }>;

// Surcharge 1 : route sans schéma, le contrôleur reçoit le corps brut (`unknown`).
// Surcharge 2 : le type du schéma doit être celui que le contrôleur attend.
type DeclareWithBody = {
  (path: string, controller: Controller, opts?: RouteOptions): RouteBuilder;
  <B>(path: string, controller: Controller<Params, B>, opts: BodyOptions<B>): RouteBuilder;
};

// Valide ctx.body avant le contrôleur : un corps invalide lève ValidationError (422)
// et le contrôleur n'est jamais appelé. L'enveloppe efface le paramètre de corps après
// vérification : la table ne stocke que des `Controller`.
function withBody<B>(schema: Schema<B>, controller: Controller<Params, B>): Controller {
  return async (ctx) => controller({ ...ctx, body: schema.parse(ctx.body) });
}

function declareWithBody(method: BodyMethod): DeclareWithBody {
  function declare(path: string, controller: Controller, opts?: RouteOptions): RouteBuilder;
  function declare<B>(path: string, controller: Controller<Params, B>, opts: BodyOptions<B>): RouteBuilder;
  function declare<B>(
    path: string,
    controller: Controller<Params, B>,
    opts?: RouteOptions & Partial<Pick<BodyOptions<B>, "body">>,
  ): RouteBuilder {
    const schema = opts?.body;
    // Sans schéma, seule la surcharge 1 est possible : B vaut alors `unknown`.
    const validateBody = schema === undefined
      ? undefined
      : (body: unknown): unknown => schema.parse(body);
    const routeController = schema === undefined
      ? controller as Controller
      : opts?.upload === undefined
        ? withBody(schema, controller)
        : controller as Controller;
    return add(method, path, routeController, opts, validateBody);
  }
  return declare;
}

export const Route = {
  get: (p: string, c: Controller, o?: RouteOptions) => add("GET", p, c, o),
  head: (p: string, c: Controller, o?: RouteOptions) => add("HEAD", p, c, o),
  post: declareWithBody("POST"),
  put: declareWithBody("PUT"),
  patch: declareWithBody("PATCH"),
  delete: (p: string, c: Controller, o?: RouteOptions) => add("DELETE", p, c, o),
  options: (p: string, c: Controller, o?: RouteOptions) =>
    add("OPTIONS", p, c, o),
  group,
  clear(): void {
    drafts = [];
    groups = [];
  },
  freeze: (opts: { defaultVersion: number }): RouteTable =>
    buildTable(drafts, opts),
} as const;
