import type {
  JourneyComment,
  JourneyDetail,
  JourneyStep,
  ListedJourney,
} from "./repo.ts";
import type { Context } from "@carnet/framework";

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
export const toV2 = (journey: ListedJourney, url: Context["url"]) =>
  Object.freeze({
    ...toV1(journey),
    author: {
      id: journey.author_id,
      displayName: journey.author,
      avatarUrl: journey.author_avatar === null
        ? null
        : url("users.avatar", { userId: journey.author_id }),
    },
    coverUrl: journey.cover_path === null
      ? null
      : url("journeys.cover", { journeyId: journey.id }),
    tags: [...journey.tags],
    commentCount: journey.comment_count,
    updatedAt: journey.updated_at.toISOString(),
  });

// ─── Consultation (JRN-04) ──────────────────────────────────────────────────

const toStep = (step: JourneyStep) =>
  Object.freeze({
    id: step.id,
    title: step.title,
    description: step.description,
    photoUrl: step.photo_path,
    position: step.position,
    happenedOn: step.happened_on.toISOString(),
  });

const toComment = (comment: JourneyComment) =>
  Object.freeze({
    id: comment.id,
    author: comment.author,
    content: comment.content,
    createdAt: comment.created_at.toISOString(),
  });

// v1 : carnet, auteur, étapes triées par position, nombre de commentaires.
export const detailV1 = (
  journey: JourneyDetail,
  steps: readonly JourneyStep[],
  commentCount: number,
) =>
  Object.freeze({
    id: journey.id,
    title: journey.title,
    summary: journey.summary,
    createdAt: journey.created_at.toISOString(),
    author: journey.author,
    coverUrl: journey.cover_path,
    steps: steps.map(toStep),
    commentCount,
  });

// v2 : en plus les commentaires non supprimés (20 premiers) et updatedAt.
export const detailV2 = (
  journey: JourneyDetail,
  steps: readonly JourneyStep[],
  comments: readonly JourneyComment[],
  commentCount: number,
) =>
  Object.freeze({
    ...detailV1(journey, steps, commentCount),
    updatedAt: journey.updated_at.toISOString(),
    comments: comments.map(toComment),
  });
