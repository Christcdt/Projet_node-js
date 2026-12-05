import type { Middleware } from "../middleware/compose.ts";
import type { Context } from "../http/types.ts";
import { HttpError } from "../http/errors.ts";
import { verifyToken, type AuthUser } from "../auth/token.ts";

const bearer = (ctx: Context): string | undefined => {
  const [scheme, token] = (ctx.headers.authorization ?? "").split(" ");
  return scheme === "Bearer" && token ? token : undefined;
};

export const auth = (): Middleware => (ctx, next) => {
  const token = bearer(ctx);
  if (!token) {
    throw new HttpError(401, "UNAUTHENTICATED", "Authentification requise", [], {
      "www-authenticate": "Bearer",
    });
  }
  return next({ user: verifyToken(token, ctx.config.auth.jwtSecret) });
};

export const optionalAuth = (): Middleware => (ctx, next) => {
  const token = bearer(ctx);
  // Si le jeton est présent mais invalide, verifyToken lève une 401.
  // Si absent, on continue en tant qu'anonyme (user: undefined).
  return next({
    user: token ? verifyToken(token, ctx.config.auth.jwtSecret) : undefined,
  });
};

export const role = (...allowed: readonly AuthUser["role"][]): Middleware => (ctx, next) => {
  if (!ctx.user) {
    throw new HttpError(401, "UNAUTHENTICATED", "Authentification requise");
  }
  if (!allowed.includes(ctx.user.role)) {
    throw new HttpError(403, "FORBIDDEN", "Accès refusé");
  }
  return next();
};