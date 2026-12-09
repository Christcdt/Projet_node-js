import type { Controller } from "@carnet/framework";
import { json, noContent, HttpError, safeJoin, update as updateTable } from "@carnet/framework";
import * as v from "@carnet/framework/validation";
import { unlink } from "node:fs/promises";
import { database as db } from "../database.ts";
import { users } from "../db/tables.ts";


const ProfileRow = v.object({
  id: v.int({ coerce: true }),
  email: v.string(),
  display_name: v.string(),
  role: v.oneOf(["user", "admin"]),
  avatar_path: v.nullable(v.string()),
});

type Profile = v.Infer<typeof ProfileRow>;

const AvatarRow = v.object({
  avatar_path: v.nullable(v.string()),
});

type Avatar = v.Infer<typeof AvatarRow>;

const requireUser = (user: unknown) => {
  if (!user) throw new HttpError(401, "UNAUTHENTICATED", "Authentification requise");
  return user as { id: number; role: string };
};

// --- USR-03 : Profil courant ---
export const me: Controller = async ({ user, url }) => {
  const current = requireUser(user);
  
  try {
    const rows = await db.from(users)
      .select("id", "email", "display_name", "role", "avatar_path")
      .where("id", "=", current.id)
      .execute(ProfileRow) as Profile[];

    const row = rows[0];

    if (!row) throw new HttpError(401, "UNAUTHENTICATED", "Authentification requise");

    return json({
      id: row.id,
      email: row.email,
      displayName: row.display_name,
      role: row.role,
      avatarUrl: row.avatar_path ? url("users.avatar", { userId: row.id }) : null,
    });
  } catch (e) {
    if (e instanceof HttpError) throw e;
    console.error("Erreur DB dans USR-03 (me) :", e);
    throw new HttpError(500, "INTERNAL_ERROR", "Erreur de base de données");
  }
};

// --- USR-04 : Mise à jour du profil ---
export const update: Controller = async ({ user, body }) => {
  const current = requireUser(user);
  const data = body as { displayName: string };

  try {
    await updateTable(users)
      .set({
        display_name: data.displayName,
        updated_at: new Date()
      })
      .where("id", "=", current.id)
      .execute(db);

    return noContent();
  } catch (e) {
    if (e instanceof HttpError) throw e;
    console.error("Erreur DB dans USR-04 (update) :", e);
    throw new HttpError(500, "INTERNAL_ERROR", "Erreur lors de la mise à jour");
  }
};

// --- USR-04 : Téléversement de l'avatar ---
export const uploadAvatar: Controller = async ({ user, files, config }) => {
  const current = requireUser(user);
  const file = files.avatar;
  
  if (!file) throw new HttpError(400, "BAD_REQUEST", "Fichier manquant");

  try {
    // On utilise db (le Query Builder)
    const beforeRows = await db.from(users)
      .select("avatar_path")
      .where("id", "=", current.id)
      .execute(AvatarRow) as Avatar[];

    const before = beforeRows[0];

    await updateTable(users)
      .set({
        avatar_path: file.name,
        updated_at: new Date()
      })
      .where("id", "=", current.id)
      .execute(db);

    if (before?.avatar_path) {
      // La base pointe déjà sur le nouveau fichier : un échec ici (fichier absent ou
      // chemin hors du dossier) ne doit pas faire échouer la requête, sinon le
      // middleware d'upload supprimerait le nouveau fichier.
      try {
        await unlink(safeJoin(config.uploads.dir, before.avatar_path));
      } catch {
        // ancien fichier laissé en place
      }
    }

    return noContent();
  } catch (e) {
    if (e instanceof HttpError) throw e;
    console.error("Erreur DB dans USR-04 (uploadAvatar) :", e);
    throw new HttpError(500, "INTERNAL_ERROR", "Erreur lors de l'upload de l'avatar");
  }
};