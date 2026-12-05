import type { Middleware } from "./compose.ts";

export const securityHeaders = (): Middleware => async (ctx, next) => {
  const response = await next();
  const headers: Record<string, string> = { ...ctx.config.securityHeaders };

  for (const [name, value] of Object.entries(response.headers)) {
    for (const existing of Object.keys(headers)) {
      if (existing.toLowerCase() === name.toLowerCase()) delete headers[existing];
    }
    headers[name] = value;
  }

  return { ...response, headers };
};
