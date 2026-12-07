import { randomUUID } from "node:crypto";
import {
  HttpError,
  QueryError,
  hashPassword,
  insertInto,
  json,
  select,
  signToken,
  table,
  v,
  verifyPassword,
} from "@carnet/framework";
import type { Controller, Executor } from "@carnet/framework";
import { database } from "../database.ts";
import { LoginSchema, RegisterSchema } from "../schemas/auth.ts";

const users = table("users", [
  "id", "email", "password_hash", "display_name", "role", "avatar_path", "created_at", "updated_at",
] as const);

const PublicUserRow = v.object({
  id: v.int(),
  email: v.string(),
  display_name: v.string(),
  role: v.oneOf(["user", "admin"]),
});
const LoginRow = v.object({
  id: v.int(),
  role: v.oneOf(["user", "admin"]),
  password_hash: v.string(),
});

const UNIQUE_VIOLATION = "23505";

const isUniqueViolation = (error: unknown): boolean => {
  const cause = error instanceof QueryError ? error.cause : error;
  return typeof cause === "object" && cause !== null && "code" in cause && cause.code === UNIQUE_VIOLATION;
};

const normalizeEmail = (email: string): string => email.trim().toLowerCase();

const toProfile = (user: v.Infer<typeof PublicUserRow>) => ({
  id: user.id,
  email: user.email,
  displayName: user.display_name,
  role: user.role,
});

type Crypto = Readonly<{
  hashPassword: typeof hashPassword;
  verifyPassword: typeof verifyPassword;
}>;

// Fabrique des contrôleurs pour un exécuteur donné : l'application passe la vraie base,
// les tests passent un faux exécuteur.
export function authControllers(db: Executor, crypto: Crypto = { hashPassword, verifyPassword }) {
  // Un hash factice par coût, calculé une seule fois : le même coût que les vrais hash,
  // sinon le temps de réponse trahirait l'absence du compte.
  const dummies = new Map<number, Promise<string>>();
  const dummy = (cost: number): Promise<string> => {
    let hash = dummies.get(cost);
    if (hash === undefined) {
      hash = crypto.hashPassword(randomUUID(), cost);
      dummies.set(cost, hash);
    }
    return hash;
  };

  const register: Controller<{}, v.Infer<typeof RegisterSchema>> = async ({ body, config }) => {
    const email = normalizeEmail(body.email);
    // Le hachage précède l'INSERT : un courriel déjà pris coûte le même temps qu'un nouveau.
    const hash = await crypto.hashPassword(body.password, config.auth.bcryptCost);
    try {
      const [user] = await insertInto(users)
        .values({ email, password_hash: hash, display_name: body.displayName, role: "user" })
        .returning("id", "email", "display_name", "role")
        .execute(db, PublicUserRow);
      if (user === undefined) throw new Error("INSERT sans ligne retournée");
      return json(toProfile(user), 201);
    } catch (error: unknown) {
      if (isUniqueViolation(error)) {
        // Message vague : il ne confirme pas que le compte existe.
        throw new HttpError(409, "REGISTRATION_CONFLICT", "Inscription impossible avec ces informations");
      }
      throw error;
    }
  };

  const login: Controller<{}, v.Infer<typeof LoginSchema>> = async ({ body, config }) => {
    const email = normalizeEmail(body.email);
    const [user] = await select(users, ["id", "role", "password_hash"], db)
      .where("email", "=", email)
      .limit(1)
      .execute(LoginRow);
    // La comparaison a toujours lieu, même sans compte : même coût, même statut, même corps.
    const hash = user?.password_hash ?? (await dummy(config.auth.bcryptCost));
    const ok = await crypto.verifyPassword(body.password, hash);
    if (user === undefined || !ok) {
      throw new HttpError(401, "INVALID_CREDENTIALS", "Courriel ou mot de passe incorrect");
    }
    const token = signToken(
      { id: user.id, role: user.role },
      config.auth.jwtSecret,
      config.auth.tokenTtlSeconds,
    );
    return json({ token, tokenType: "Bearer", expiresIn: config.auth.tokenTtlSeconds });
  };

  return { register, login };
}

export const { register, login } = authControllers(database);