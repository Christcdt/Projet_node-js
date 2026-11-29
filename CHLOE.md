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
