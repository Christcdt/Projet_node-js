import { errorBody, HttpError } from "../http/errors.ts";
import { json } from "../http/responses.ts";
import type { Middleware } from "./compose.ts";

export const errors = (
  report: (error: unknown) => void = console.error,
): Middleware => async (ctx, next) => {
  try {
    return await next();
  } catch (error: unknown) {
    if (error instanceof HttpError) {
      return {
        ...json(errorBody(error.code, error.message, error.details), error.status),
        headers: error.headers,
      };
    }

    report(error);
    const message = ctx.config.env === "production"
      ? "Erreur interne"
      : error instanceof Error
        ? error.message
        : String(error);

    return json(errorBody("INTERNAL_ERROR", message), 500);
  }
};
