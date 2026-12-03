import type { Context } from "../http/types.ts";
import type { Middleware } from "./compose.ts";

export type LogLine = Readonly<{
  ms: number;
  ip: string;
  method: string;
  url: string;
  userAgent: string;
  status: number;
  route: string;
}>;

export type LogSink = (line: LogLine) => void;

const header = (ctx: Context, name: string): string | undefined =>
  Object.entries(ctx.headers).find(
    ([key]) => key.toLowerCase() === name,
  )?.[1];

export const logger = (
  sink: LogSink = (line) => console.log(JSON.stringify(line)),
): Middleware => async (ctx, next) => {
  const start = performance.now();
  let status = 500;

  try {
    const response = await next();
    status = response.status;
    return response;
  } finally {
    const ms = Math.round(performance.now() - start);
    const queryIndex = ctx.path.indexOf("?");
    ctx.metrics?.request?.(ms, status);
    sink({
      ms,
      ip: ctx.ip,
      method: ctx.method,
      url: queryIndex === -1 ? ctx.path : ctx.path.slice(0, queryIndex),
      userAgent: header(ctx, "user-agent") ?? "-",
      status,
      route: ctx.route.name ?? "-",
    });
  }
};
