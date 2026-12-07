import { createKernel, postgres} from "@carnet/framework";
import { database as dbConfig} from "./database.ts";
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

export const database = postgres();

export const kernel = createKernel({
  config,
  database,
  migrations: fileURLToPath(new URL("../migrations", import.meta.url)),
  middleware: [
    securityHeaders(), // Ajoute aussi les en-têtes aux réponses d’erreur.
    cors(), // Permet au navigateur de lire les erreurs pour une origine autorisée.
    logger(), // Encadre errors() pour journaliser le statut final.
    errors(), // Convertit les exceptions de la suite en réponses HTTP.
    rateLimit(), // Refuse les excès avant de lire et traiter leurs corps.
    compression(), // Compresse les réponses de données et laisse les flux intacts.
    body(), // Analyse le corps avant l’appel du contrôleur.
  ],
});
