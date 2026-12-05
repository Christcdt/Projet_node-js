import jwt from "jsonwebtoken";
import { HttpError } from "../http/errors.ts";
import * as v from "../validation/index.ts";

export type AuthUser = Readonly<{ id: number; role: "user" | "admin" }>;

const Claims = v.object({
  sub: v.int({ coerce: true, min: 1 }),
  role: v.oneOf(["user", "admin"]),
});

export const signToken = (user: AuthUser, secret: string, ttlSeconds: number): string =>
  jwt.sign({ role: user.role }, secret, {
    algorithm: "HS256",
    subject: String(user.id),
    expiresIn: ttlSeconds,
  });

export function verifyToken(token: string, secret: string): AuthUser {
  let payload: unknown;
  try {
    payload = jwt.verify(token, secret, { algorithms: ["HS256"] });
  } catch (e: unknown) {
    const code = e instanceof jwt.TokenExpiredError ? "TOKEN_EXPIRED" : "TOKEN_INVALID";
    throw new HttpError(401, code, "Authentification requise", [], {
      "www-authenticate": "Bearer",
    });
  }

  const claims = Claims.safeParse(payload);
  if (!claims.ok) {
    throw new HttpError(401, "TOKEN_INVALID", "Authentification requise");
  }

  return { 
  id: claims.value.sub, 
  role: claims.value.role as "user" | "admin" 
}
}