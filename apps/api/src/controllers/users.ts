import type { Controller } from "@carnet/framework";
import { json, noContent, HttpError, serveFile } from "@carnet/framework";
import { db } from "@carnet/framework";
import { users } from "../db/tables.ts"; // Adapte le chemin selon ton projet
import * as v from "@carnet/framework/validation";
import type { ProfileUpdate } from "../schemas/users.ts";
import { unlink } from "node:fs/promises";
import { join } from "node:path";

// Schéma de validation pour la lecture en base
const ProfileRow = v.object({
  id: v.int({ coerce: true }),
  email: v.string(),
  display_name: v.string(),
  role: v.oneOf(["user", "admin"]),
  avatar_path: v.optional(v.string()),
});

const AvatarRow = v.object({
  avatar_path: v.optional(v.string()),
});

// Helper pour s'assurer que l'utilisateur est connecté
const requireUser = (user: unknown) => {
  if (!user) throw new HttpError(401, "UNAUTHENTICATED", "Authentification requise");
  return user as { id: number; role: string };
};

// USR-03 : GET /me
export const me: Controller = async ({ user, url }) => {
  const current = requireUser(user);
  
  const [row] = await db.from(users)
    .select("id", "email", "display_name", "role", "avatar_path")
    .where("id", "=", current.id)
    .execute(ProfileRow);

  if (!row) throw new HttpError(401, "UNAUTHENTICATED", "Authentification requise");

  return json({
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    role: row.role,
    avatarUrl: row.avatar_path ? url("users.avatar", { userId: row.id }) : null,
  });
};

// USR-04 : PATCH /me
export const update: Controller<unknown, ProfileUpdate> = async ({ user, body }) => {
  const current = requireUser(user);

  await db.from(users)
    .update({ display_name: body.displayName, updated_at: db.rawExpr("now()") })
    .where("id", "=", current.id)
    .execute();

  return noContent();
};

// USR-04 : PUT /me/avatar
export const uploadAvatar: Controller = async ({ user, files, config }) => {
  const current = requireUser(user);
  const file = files.avatar; // Garanti par required: true dans la route
  if (!file) throw new HttpError(400, "BAD_REQUEST", "Fichier manquant");

  // 1. Récupérer l'ancien avatar
  const [before] = await db.from(users)
    .select("avatar_path")
    .where("id", "=", current.id)
    .execute(AvatarRow);

  // 2. Mettre à jour en base (file.name est généré par le middleware FILE-01)
  await db.from(users)
    .update({ avatar_path: file.name, updated_at: db.rawExpr("now()") })
    .where("id", "=", current.id)
    .execute();

  // 3. Supprimer l'ancien fichier après succès
  if (before?.avatar_path) {
    await unlink(join(config.uploads.dir, before.avatar_path)).catch(() => undefined);
  }

  return noContent();
};

// USR-04 : GET /users/{userId}/avatar
export const avatar: Controller<{ userId: string }> = async ({ params, config }) => {
  const userId = Number(params.userId);

  const [row] = await db.from(users)
    .select("avatar_path")
    .where("id", "=", userId)
    .execute(AvatarRow);

  if (!row || !row.avatar_path) {
    throw new HttpError(404, "NOT_FOUND", "Avatar introuvable");
  }

  return serveFile(join(config.uploads.dir, row.avatar_path));
};