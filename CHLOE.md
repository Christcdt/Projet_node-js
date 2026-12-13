# Chloé

## Travail réalisé le 11 novembre 2026

J’ai préparé les fondations techniques du projet :

- J’ai organisé le dépôt en monorepo npm : le framework est dans `packages/framework` et l’API dans `apps/api`. Un monorepo permet de garder plusieurs paquets dans le même dépôt.
- J’ai relié l’API au framework avec npm workspaces. L’API peut ainsi utiliser la version locale du framework.
- J’ai créé le point d’entrée du framework (`packages/framework/src/index.ts`).
- J’ai activé TypeScript strict et ajouté `npm run typecheck`. Cette commande vérifie les types.
- J’ai ajouté une CI GitHub Actions qui installe les dépendances et lance le typecheck sur les pull requests et les pushs vers `main`.
- J’ai complété le `.gitignore` pour éviter d’ajouter à Git les dépendances locales, les fichiers `.env`, le dossier `dist` et les fichiers d’IDE.

Le typecheck passe actuellement. Le framework contient encore seulement un point d’entrée vide, et l’API n’a pas encore de code TypeScript : le contrôle vérifiera davantage de code quand ces fichiers seront ajoutés.

## Travail réalisé le 22 novembre 2026

- J’ai ajouté Vitest et un workflow GitHub Actions dédié aux tests. Il installe les dépendances puis lance `npm test` sur les pull requests et les pushs vers `main`.
- `npm test` vérifie que les tests couvrent 100 % du code du framework.
- Chaque test a son dossier temporaire et ses propres réglages. Les requêtes SQL sont simulées.

Vitest trouve les fichiers `*.test.ts` dans `packages/framework/test/`. Il charge `setup.ts`, qui prépare un environnement propre avant chaque test et le nettoie après.

- `setup.ts` remet les routes à zéro quand elles existent, crée un dossier temporaire, prépare une configuration et un faux exécuteur SQL. Après chaque test, il supprime le dossier, rétablit les minuteurs et nettoie les limiteurs s’ils existent.
- `helpers/context.ts` garde le chemin du dossier temporaire courant pour les autres helpers.
- `helpers/config.ts` crée une nouvelle configuration de test et permet d’en remplacer certains réglages.
- `helpers/executor.ts` fournit un faux exécuteur SQL qui enregistre les requêtes et renvoie une réponse vide.
- `setup.test.ts` vérifie que ces outils fonctionnent. Il ne teste pas l’application dans `apps/api/`.

Le typecheck passe et les tests passent avec l’ordre aléatoire activé. La couverture reste à 100 % sur zéro élément tant que le point d’entrée du framework ne contient pas de code exécutable.

À cette date, le typecheck passait. Le framework ne contenait encore qu’un point d’entrée, et l’API n’avait pas encore de code TypeScript.

## Travail réalisé le 29 novembre 2026

J’ai ajouté la composition des middlewares HTTP :

- J’ai créé `packages/framework/src/middleware/compose.ts` avec les types `ContextPatch`, `Next` et `Middleware`, puis `compose()` pour exécuter les middlewares en chaîne autour du contrôleur.
- Chaque appel à `next()` continue avec le contexte courant ou avec une copie enrichie par `body`, `user` et `files`. Un second appel à `next()` pour le même niveau rejette la promesse avec une erreur.
- J’ai exporté `compose` et ses types depuis le point d’entrée du framework.
- J’ai ajouté `packages/framework/test/middleware/compose.test.ts` : les tests vérifient l’ordre avant/après, la transmission du contexte sans mutation et l’erreur en cas de double appel à `next()`.
- J’ai complété `packages/framework/test/validation/validation.test.ts` pour couvrir les validateurs déjà présents : sans ces cas, `npm test` échouait sur le seuil de couverture globale à 100 %.
- `npm test` passe avec 28 tests et 100 % de couverture ; `npm run typecheck` passe également.


J’ai centralisé la gestion des erreurs HTTP dans le framework :

- J’ai ajouté `packages/framework/src/http/errors.ts` avec `HttpError`, le type `ErrorDetail` et `errorBody()`. Les erreurs HTTP peuvent porter un statut, un code, un message, des détails de validation et des en-têtes.
- J’ai ajouté `packages/framework/src/middleware/errors.ts`. Le middleware attend `next()` dans un `try/catch` et convertit les erreurs en réponses JSON au format `{ error: { code, message, details } }`. Il conserve le statut et les en-têtes d’une `HttpError`.
- En production, les erreurs qui ne sont pas des `HttpError` renvoient `500` avec le message « Erreur interne ». L’erreur originale est envoyée au journal serveur ; en développement et en test, son message reste visible.
- `schema.parse()` lève maintenant une `HttpError` 400 avec le code `VALIDATION_ERROR` et les problèmes dans `details`. Le middleware renvoie ainsi les erreurs de validation dans le format commun.
- J’ai exporté ces nouveaux types et fonctions depuis `packages/framework/src/index.ts`.
- J’ai ajouté des tests pour `HttpError`, `Error`, les valeurs levées non `Error`, les erreurs de validation, le masquage des erreurs internes en production et une exception levée après `await next()`.

`npm test` passe avec 35 tests et 100 % de couverture ; `npm run typecheck` passe également. Le dépôt ne contient pas encore de routeur ni de point d’entrée serveur : l’ajout de `errors()` à leur chaîne de traitement reste à vérifier quand ces composants seront créés.

J’ai ajouté l’écriture des réponses HTTP au kernel et la lecture limitée des corps JSON :

- `packages/framework/src/kernel/node-adapter.ts` fournit `writeResponse()`. Il attend la réponse complète, sérialise le contenu avant `writeHead()` et écrit uniquement la réponse finale. Un rejet ou une erreur de sérialisation produit le 500 générique de dernier recours.
- L’adaptateur vérifie `headersSent` et `writableEnded` avant d’écrire. Il prend en charge les réponses HEAD sans corps en gardant `Content-Length`, les réponses vides et les flux ; si le client ferme la connexion, le flux est détruit, et une erreur de flux détruit la réponse.
- `packages/framework/src/middleware/body.ts` fournit `readBody()` et `body()`. La lecture compte les octets des morceaux reçus et lève une `HttpError` 413 dès que la limite est franchie. Les corps `application/json` sont analysés en `unknown`; un JSON invalide produit une 400. Les corps vides transmettent `undefined`, tandis que les autres types, dont multipart, restent disponibles pour les middlewares suivants.
- J’ai exporté `writeResponse`, `body` et `readBody` depuis `packages/framework/src/index.ts`.
- Les tests couvrent le court-circuit, la réponse finale après `next()`, le rejet asynchrone différé sans `unhandledRejection`, l’erreur de sérialisation, HEAD, les flux, le comptage des octets, l’arrêt à la limite, le JSON invalide, les corps vides et multipart.

`npm test` passe avec 56 tests et 100 % de couverture ; `npm run typecheck` passe également.

## Travail réalisé le 3 décembre 2026

J’ai ajouté la journalisation des requêtes et la compression négociée :

- `packages/framework/src/middleware/logger.ts` mesure la durée autour de `next()` et écrit une ligne après son retour, y compris si une erreur remonte. La ligne contient la durée, l’IP, la méthode, le chemin sans query, l’agent utilisateur, le statut HTTP et le nom de route. Le sink est injectable ; le corps et l’en-tête Authorization ne sont jamais ajoutés à la ligne. Il doit précéder `errors()` dans la liste des middlewares pour enregistrer son statut final.
- Le logger transmet la durée et le statut au hook `metrics.request`. La configuration du kernel peut injecter ces métriques dans le contexte ; le middleware de compression utilise aussi `metrics.compressed` pour transmettre les tailles avant et après compression.
- `packages/framework/src/middleware/compression.ts` négocie Brotli, gzip ou deflate à partir des facteurs `q`, sérialise les réponses `data` et compresse de façon asynchrone au-dessus de 1 Ko par défaut. Il ajoute `Vary: Accept-Encoding` aux réponses éligibles et retire un éventuel `Content-Length` devenu invalide après compression.
- La compression ignore les réponses sans corps de données, les statuts 1xx, 204, 205 et 304, les flux (dont SSE), les images autres que SVG et les réponses qui portent déjà `Content-Encoding`.
- J’ai ajouté les tests de journalisation et `packages/framework/test/middleware/compression.test.ts`, couvrant les statuts 404/405/429, les erreurs, les q-values, les encodages gzip/Brotli/deflate, le seuil, `Vary`, les métriques et les exclusions.

`npm run typecheck` passe. `npm test` passe avec 202 tests et 100 % de couverture (instructions, branches, fonctions et lignes).

## Travail réalisé le 3 décembre 2026

J’ai regroupé les vérifications de l’ordre des middlewares dans `packages/framework/test/middleware/order.test.ts` :

- Un test vérifie l’ordre exact des middlewares globaux enregistrés, des groupes externe puis interne, et de la route.
- Un test confirme qu’une route sans middleware répond normalement.
- Un test confirme que les middlewares globaux s’exécutent aussi pour les réponses 404 et 405.
- Le kernel de cette branche (`packages/framework/src/kernel/kernel.ts`) composait déjà les middlewares globaux avant ceux de la route et les appliquait aux erreurs de résolution. Je n’ai donc pas modifié son comportement.

Je n’ai pas lancé les tests ni le typecheck pour ce changement.

## Travail réalisé le 3 décembre 2026 — PR3.2

J’ai ajouté la limitation de débit en fenêtre glissante :

- `packages/framework/src/middleware/rate-limit.ts` garde les horodatages par IP, renvoie `429` avec `Retry-After` arrondi à la seconde supérieure et ne programme qu’une minuterie par IP. La minuterie suivante est calée sur l’expiration la plus proche et disparaît quand la liste est vide. `dispose()` annule toutes les minuteries.
- Le middleware `rateLimit({ skip })` utilise les valeurs `rateLimit.max` et `rateLimit.windowMs` de la configuration. `skip(ctx)` permet d’exclure une route telle que `/health`.
- `packages/framework/src/kernel/kernel.ts` récupère automatiquement les middlewares globaux disposables et les libère dans `stop()`, même si aucun serveur n’a été démarré.
- L’option `server.trustProxy`, désactivée par défaut, autorise la lecture du premier IP de `X-Forwarded-For` uniquement quand le déploiement déclare le proxy de confiance. Elle est exposée par `TRUST_PROXY` dans `.env.example` et la configuration de l’API.
- `packages/framework/test/middleware/rate-limit.test.ts` vérifie les réponses 429 et `Retry-After`, la reprise après expiration, l’isolation par IP, `skip`, la confiance proxy, l’annulation des minuteries et l’arrêt du kernel.

`npm run typecheck` passe. `npm test` passe avec 186 tests et 100 % de couverture.

## Travail réalisé le 5 décembre 2026 — PR4.1

J’ai ajouté le schéma métier et les données de démonstration de l’API :

- Les migrations créent `users`, `journeys`, `journey_tags`, `steps` et `comments`, avec des identifiants `integer`, les clés étrangères et les index. `comments.deleted_at` permet la suppression logique ; la contrainte d’unicité des positions d’étapes est différée jusqu’à la fin de la transaction.
- `apps/api/src/seed.ts` utilise le Query Builder pour créer trois comptes dont un administrateur, des carnets publics et privés, des étapes, des tags et des commentaires. Les mots de passe viennent des variables `SEED_ADMIN_PASSWORD`, `SEED_USER_PASSWORD` et `SEED_SECOND_USER_PASSWORD` et sont stockés sous forme de hash scrypt.
- Le seed applique les migrations et écrit ses données dans une transaction. Il s’arrête si les comptes de démonstration sont présents partiellement.

`npm run typecheck` passe après correction des types du hash scrypt et de l’insertion des identifiants.

## Travail réalisé le 5 décembre 2026 — PR3.8

J'ai livré les en-têtes de sécurité, l'outil de migrations et le Dockerfile :

- `packages/framework/src/middleware/security-headers.ts` fusionne `ctx.config.securityHeaders` sur toutes les réponses (y compris les erreurs) : un en-tête posé par un contrôleur a toujours la priorité sur le défaut. Il doit précéder `errors()` dans la pile.
- `packages/framework/src/query/migrate.ts` applique les fichiers `*.sql` d'un répertoire dans l'ordre, avec un suivi des migrations déjà jouées.
- `Dockerfile` multi-étapes + `.dockerignore` : build rolldown puis image d'exécution allégée, variables d'environnement lues au démarrage.
- Le workflow `build.yml` vérifie la compilation en CI.

## Travail réalisé le 5 décembre 2026 — PR4.4 (OPS-01, OPS-02, OPS-04)

J'ai livré le déploiement Docker Compose et le domaine HTTPS :

- `docker-compose.yml` : trois services — PostgreSQL (volume persistant), l'API et Caddy en reverse proxy — avec `restart: unless-stopped` pour le redémarrage automatique après reboot.
- `Caddyfile` : Caddy termine TLS sur le domaine (`DOMAIN` du `.env`) et sert l'API en HTTPS ; seuls les ports 80/443 sont publiés, PostgreSQL et l'API restent internes.
- `.env.example` documente `DOMAIN`, `POSTGRES_PASSWORD`, `JWT_SECRET` et les variables facultatives ; le README décrit le budget (VPS OVHcloud + domaine `.fr`), le pare-feu UFW et la vérification `/health` en HTTPS après `sudo reboot`.

## Travail réalisé le 7 décembre 2026 — PR4.7 (STP-01, STP-02)

J'ai livré l'ajout et le déplacement d'étapes dans un carnet :

- `apps/api/src/journeys/steps.ts` : `POST /v1/journeys/{journeyId}/steps` sous `auth()` avec `upload` optionnel (photo). Ajout à la première position libre ou insertion à une position choisie — les étapes suivantes sont décalées dans la même transaction (`position = position + 1`, la contrainte unique est `DEFERRABLE`).
- Seule la propriétaire peut modifier son carnet : invisible → 404, pas autrice → 403, comme sur PATCH/DELETE. L'étape créée répond 201 avec sa position.

## Travail réalisé le 7 décembre 2026 — PR4.9 (CMT-01, CMT-02)

J'ai livré les commentaires des carnets :

- `apps/api/src/routes/comments.ts` : `GET /v1/journeys/{journeyId}/comments` (lecture sous `optionalAuth`, seuls les non supprimés) et une variante `.html` servie via `respond` — la démonstration de l'ouverture des formats exigée par HTTP-02.
- `POST /v1/journeys/{journeyId}/comments` sous `auth()` (corps `content` validé) → 201.
- `DELETE /v1/comments/{commentId}` : suppression logique (`deleted_at`) — le commentaire disparaît des listes mais reste en base. Règle 404/403 identique : invisible → 404, pas l'auteur → 403.

## Travail réalisé le 7 décembre 2026 — PR5.1

J'ai vérifié et complété le README pour qu'un lecteur puisse démarrer : démarrage local (`.env`, `npm run dev`, migrations automatiques), le seed, les endpoints exposés, les vérifications (`typecheck`, tests à 100 %, `check`) et la procédure de mise en production avec Docker et Caddy.
