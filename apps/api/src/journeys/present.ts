import type { ListedJourney } from "./repo.ts";

// Forme réduite v1 : figée, l'ajout de v2 ne la change pas.
export const toV1 = (journey: ListedJourney) =>
  Object.freeze({
    id: journey.id,
    title: journey.title,
    summary: journey.summary,
    createdAt: journey.created_at.toISOString(),
    stepCount: journey.step_count,
  });

// Forme détaillée v2 : ajoute auteur, coverUrl, tags, commentCount, updatedAt.
export const toV2 = (journey: ListedJourney) =>
  Object.freeze({
    ...toV1(journey),
    author: journey.author,
    coverUrl: journey.cover_path,
    tags: [...journey.tags],
    commentCount: journey.comment_count,
    updatedAt: journey.updated_at.toISOString(),
  });
