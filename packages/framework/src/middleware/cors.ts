import { errorBody } from "../http/errors.ts";
import { json } from "../http/responses.ts";
import type { Middleware } from "./compose.ts";

export const cors = (): Middleware => async (ctx, next) => {
  const { enabled, origins } = ctx.config.cors;
  const origin = ctx.headers["origin"];
  if (!enabled || origin === undefined) return next();

  if (!origins.includes(origin)) {
    return json(errorBody("CORS_FORBIDDEN", "Origine non autorisée"), 403);
  }

  const base = {
    "access-control-allow-origin": origin,
    vary: "Origin",
  };

  const withOriginVary = (headers: Readonly<Record<string, string>>) => {
    const varyName = Object.keys(headers).find((name) => name.toLowerCase() === "vary") ?? "vary";
    const current = headers[varyName];
    if (current?.trim() === "*") return { ...headers, [varyName]: "Origin" };

    const values = (current ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);
    if (!values.some((value) => value.toLowerCase() === "origin")) {
      values.push("Origin");
    }
    return { ...headers, [varyName]: values.join(", ") };
  };

  if (
    ctx.method === "OPTIONS" &&
    ctx.headers["access-control-request-method"] !== undefined &&
    ctx.allowedMethods.length > 0
  ) {
    return {
      status: 204,
      headers: {
        ...base,
        "access-control-allow-methods": ctx.allowedMethods.join(", "),
        "access-control-allow-headers": "authorization, content-type",
        "access-control-max-age": "600",
      },
      body: { kind: "empty" as const },
    };
  }

  const response = await next();
  return {
    ...response,
    headers: {
      ...withOriginVary(response.headers),
      "access-control-allow-origin": origin,
    },
  };
};
