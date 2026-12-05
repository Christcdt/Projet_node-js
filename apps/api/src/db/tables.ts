import { table } from "@carnet/framework";

// Schéma métier du carnet de voyage (cf. APP-01 : migrations à venir).
// Les colonnes listées ici sont celles utilisées par les requêtes ;
// toute colonne ajoutée par les migrations peut être déclarée ensuite.

export const users = table("users", [
  "id",
  "name",
  "email",
  "password_hash",
  "role",
  "created_at",
]);

export const journeys = table("journeys", [
  "id",
  "author_id",
  "title",
  "summary",
  "cover_url",
  "visibility",
  "created_at",
  "updated_at",
]);

export const journeyTags = table("journey_tags", ["journey_id", "tag"]);

export const steps = table("steps", ["id", "journey_id", "position"]);

export const comments = table("comments", [
  "id",
  "journey_id",
  "author_id",
  "body",
  "deleted_at",
  "created_at",
]);
