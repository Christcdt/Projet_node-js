import { createKernel, createMetrics } from "@carnet/framework";
import { database } from "./database.ts";
import { fileURLToPath } from "node:url";
import {
  body,
  compression,
  cors,
  errors,
  logger,
  rateLimit,
  securityHeaders,
} from "@carnet/framework/middlewares";
import config from "./config.ts";
import { isSystemRoute } from "./controllers/system.ts";

// Une seule instance, partagée avec les contrôleurs : c'est celle que boot() connecte.
export { database };

// Le collecteur est alimenté par logger(), compression() et rateLimit(), et lu par /metrics.
export const metrics = createMetrics();

export const kernel = createKernel({
  config,
  database,
  metrics,
  migrations: fileURLToPath(new URL("../migrations", import.meta.url)),
  middleware: [
    securityHeaders(), // Ajoute aussi les en-têtes aux réponses d’erreur.
    cors(), // Permet au navigateur de lire les erreurs pour une origine autorisée.
    logger(), // Encadre errors() pour journaliser le statut final.
    errors(), // Convertit les exceptions de la suite en réponses HTTP.
    rateLimit({ skip: isSystemRoute }), // /health et /metrics restent joignables pendant une rafale.
    compression(), // Compresse les réponses de données et laisse les flux intacts.
    body(), // Analyse le corps avant l’appel du contrôleur.
  ],
});