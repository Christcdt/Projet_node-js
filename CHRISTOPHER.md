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




## Travail réalisé le 4 décembre 2026 — semaines 2 et 3 (rattrapage documentaire)

Entrée de synthèse pour les blocs mergés entre la semaine 2 et la semaine 3, détaillés dans les PR #17 à #27 :

- **1.10 (CFG-01, CFG-02)** : `packages/framework/src/config/` définit `FrameworkConfig`, `validateConfig` et `ConfigError`. La configuration est validée au démarrage avec le validateur maison ; `apps/api/src/config.ts` lit les variables `.env.example` (PORT, DATABASE_URL, JWT_SECRET, CORS, uploads, rate-limit…).
- **2.3 (VAL-02, VAL-03)** : `validation/composites.ts` ajoute `object` (nettoyage des clés inconnues, détail `{path: "inconnu"}` sur erreur 402), `array`, `oneOf`, `optional`, `withDefault` et `refine`. Les clés supplémentaires du corps disparaissent au nettoyage.
- **2.9 (VAL-04)** : les routes acceptent `body: schema` ; le corps JSON est validé avant le contrôleur et une entrée invalide répond `422 ValidationError` au format unique.
- **2.6 + 3.1 (QB-01 à QB-06)** : le Query Builder PostgreSQL typé : `postgres()` (pool pg + `executor()`), `table()` avec colonnes vérifiées, `select` (colonnes, alias, `count`, `countDistinct`, `max`, `arrayAgg`), les conditions `=`, `<>`, `<`, `<=`, `>`, `>=`, `ilike`, `in`, `is null`, `is not null` et `matches` (plein-texte `@@ plainto_tsquery('french', …)`), les jointures `innerJoin`/`leftJoin`, `groupBy`, `orderBy`, `limit`/`offset`, `withTotal()` (`COUNT(*) OVER()`), et l'écriture `insertInto`/`update`/`deleteFrom`/`increment`/`returning`. Toutes les valeurs sont liées en paramètres `$n`.
- **3.5 (QB-05 suite)** : `transaction()` pose `BEGIN`/`COMMIT` sur un client dédié du pool et fait `ROLLBACK` en cas d'erreur ; `postgres().transaction()` le branche sur la base, et `transaction.ts` passe un `Db` typé au travail.

## Travail réalisé le 5 décembre 2026 — PR3.7 (SEC-01, SEC-02, SEC-03)

- `packages/framework/src/auth/password.ts` : `hashPassword`/`verifyPassword` via bcryptjs (coût configurable `BCRYPT_COST`, 4–15, défaut 12).
- `packages/framework/src/auth/token.ts` : `signToken`/`verifyToken` — JWT HS256 avec `sub` (identifiant), `role`, `iat`, `exp`, TTL configurable (`TOKEN_TTL`). `AuthUser` peuple `ctx.user`.
- `middleware/auth.ts` : `auth()` exige `Authorization: Bearer` et répond 401 (`www-authenticate: Bearer`) sinon ; `optionalAuth()` laisse passer l'anonyme mais lève sur jeton invalide ; `role(...)` répond 403 si le rôle n'est pas autorisé.

## Travail réalisé le 7 décembre 2026 — PR4.2 (USR-01, USR-02)

- `apps/api/src/schemas/auth.ts` : `RegisterSchema` (email regex, `displayName`, mot de passe ≥ 10 caractères et ≤ 72 octets) et `LoginSchema`.
- `apps/api/src/controllers/auth.ts` : `register` hache le mot de passe et insère l'utilisateur (201 + profil, conflit email → erreur nommée) ; `login` vérifie le hash et répond `{ token, tokenType: "Bearer", expiresIn }`.
- `routes/auth.ts` : `POST /v1/auth/register` et `POST /v1/auth/login` avec `body:` validé à la déclaration.

## Travail réalisé le 7 décembre 2026 — PR4.6 (USR-03, USR-04)

- `apps/api/src/controllers/users.ts` : `GET /v1/me` (profil), `PATCH /v1/me` (`ProfileUpdate` : displayName, avatar), `PUT /v1/me/avatar` (multipart via l'option `upload`, image vérifiée par signature).
- Groupe `prefix: "/me", as: "me."` sous `auth()` dans `routes/auth.ts`.

## Travail réalisé le 8 décembre 2026 — PR4.10 (RX-01 à RX-04)

- `packages/framework/src/metrics.ts` : compteurs du framework (requêtes, durées, statuts), exposés via le hook `metrics.request` déjà appelé par le logger.
- `controllers/system.ts` + `routes/system.ts` : `GET /metrics` (non versionné) sous `auth()` + `role("admin")` — seuls les administrateurs lisent les métriques.
