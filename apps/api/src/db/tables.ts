import { table } from "@carnet/framework";

// Schéma métier du carnet de voyage, aligné sur les migrations APP-01
// (apps/api/migrations/00{1,2,3}_*.sql).

export const users = table("users", [
  "id",
  "email",
  "password_hash",
  "display_name",
  "role",
  "avatar_path",
  "created_at",
  "updated_at",
]);

export const journeys = table("journeys", [
  "id",
  "author_id",
  "title",
  "summary",
  "cover_path",
  "visibility",
  "created_at",
  "updated_at",
  "search",
]);

export const journeyTags = table("journey_tags", ["journey_id", "tag"]);

export const steps = table("steps", [
  "id",
  "journey_id",
  "title",
  "description",
  "photo_path",
  "position",
  "happened_on",
]);

export const comments = table("comments", [
  "id",
  "journey_id",
  "author_id",
  "content",
  "created_at",
  "deleted_at",
]);
