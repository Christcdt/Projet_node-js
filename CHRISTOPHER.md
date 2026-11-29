# Christopher

## Travail réalisé le 17 novembre 2026

- J'ai crée le dossier validation qui contient `core.ts` et `scalars.ts` à l'emplacement `packages/framework/src/validation`.
- J'ai créé le fichier `core.ts` qui définit les types de base (`Schema`, `Result`, `Issue`) et la fonction utilitaire `schema` pour construire des validateurs.
- J'ai ajouté le fichier `scalars.ts` avec les validateurs concrets pour les types simples : `string`, `int` et `boolean`.
- J'ai ajouté la gestion des erreurs avec un système de `path` et de `code` pour identifier précisément les problèmes (ex: `min`, `max`, `pattern`).

## Travail réalisé le 29 novembre 2026

- J'ai créé le fichier `rolldown.config.ts` à la racine : il produit `dist/main.js` en ESM, avec sourcemap, depuis `apps/api/src/main.ts`.
- J'ai laissé externes les dépendances de production (`pg`, `bcryptjs`, `jsonwebtoken`) et les modules `node:`.
- J'ai ajouté dans `package.json` les scripts `dev` (`tsx watch`), `build`, `start` et `check` (qui enchaîne typecheck, tests et build).
- J'ai ajouté les dépendances de développement `rolldown` et `tsx`.
- J'ai vérifié que `npm run build` produit `dist/main.js` et que `node dist/main.js` démarre sans source TypeScript.



