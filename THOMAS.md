# Thomas

## Travail réalisé le 5 décembre 2026 — 4.3

Sur la branche `4.3/liste-des-carnets-v1-et-v2`, j'ai livré la liste des carnets en v1 et v2 (JRN-01, JRN-02) :

- `apps/api/src/db/tables.ts` : définitions `TableDef` des tables métier (users, journeys, journey_tags, steps, comments) attendues par les migrations APP-01.
- `apps/api/src/journeys/repo.ts` : `listJourneys(executor, filters, userId)` construit une seule requête partagée par les deux versions — jointure auteur, `COUNT(DISTINCT)` des étapes et des commentaires non supprimés (`comments.id IS NULL OR comments.deleted_at IS NULL`, la suppression est logique), `COUNT(*) OVER()` pour le total, filtres auteur/visibilité/recherche, tri `created|steps|comments`, pagination `LIMIT`/`OFFSET`. Une seconde requête rattache les tags des carnets de la page.
- Visibilité : anonyme → `visibility = 'public'` ; connecté → `visibility = 'public' OR author_id = moi` (un carnet privé n'est visible que par son autrice). Le filtre `visibility=private` d'un anonyme retourne naturellement une liste vide.
- `apps/api/src/journeys/present.ts` : `toV1` (forme réduite figée : id, title, summary, createdAt, stepCount) et `toV2` (ajoute author, coverUrl, tags, commentCount, updatedAt). Requêtes partagées, présentation séparée.
- `apps/api/src/routes/journeys.ts` : `GET /v1/journeys` et `GET /v2/journeys` (groupe `version: 2, as: "v2."`), paramètres validés par schéma `v.object` avec défauts, `size` ramené à 50 sans erreur, réponse `{ data, meta: { page, size, total } }`.
- `apps/api/src/kernel.ts` expose désormais `database` pour que les routes obtiennent l'`Executor` sans se connecter avant `boot()`.

**Extensions du framework nécessaires au ticket** (la règle « un manque se corrige dans le framework, avec son test ») :

- `SelectBuilder.orWhere(col, op, value)` dans `query/select.ts` + `query/conditions.ts` : la condition est groupée entre parenthèses avec la précédente (`(a OR b)`), les `where` suivants restent en `AND`. Un `orWhere` sans condition précédente lève une `QueryError`.
- `v.nullable(inner)` dans `validation/composites.ts` : accepte `null`, délègue le reste au schéma interne — requis pour `cover_url` NULL en base.
- `index.ts` exporte les types `Schema`, `Infer`, `Issue`, `Result`.

Les tests (`test/journeys.test.ts`, `test/query/orwhere.test.ts`, `test/composites.test.ts`) couvrent : le SQL généré pour chaque cas de visibilité, le groupement OR/AND, les filtres et la pagination, le total et les tags, et un test qui fige les clés de la forme v1. `npm run typecheck` et `npm test` passent avec une couverture à 100 %.

**Limite assumée** : les routes déclarent le schéma attendu par APP-01 (migrations non encore livrées) ; la liste fonctionne dès que la base existe.

## Travail réalisé le 4 décembre 2026 — 3.6

Sur la branche `3.6/televersement-et-service-de-fichiers`, réappliquée sur le `main` à jour :

- `files/multipart.ts` : `extractBoundary` (frontière simple ou entre guillemets) et `parseMultipart`, qui découpe le corps sur la frontière et sépare champs texte et fichiers.
- `files/store.ts` : `safeJoin` refuse tout chemin sortant de la racine ; `detectFileType` identifie jpeg/png/webp par signature d'octets ; `storeUpload` refuse par 415 un type non signé ou non autorisé et écrit sous un nom UUID généré avec `flag: "wx"`.
- `middleware/upload.ts` : option de route `upload: { field, required }`, câblée dans `freeze()` en tête de la pile de la route. Les champs texte passent en `body`, le fichier stocké en `files`, et un fichier requis absent donne une 422 au format unique.
- `files/serve.ts` : `serveFile` vérifie `realpath` contre la racine réelle (liens symboliques refusés), refuse répertoires et inexistants en 404, et sert en streaming avec `content-length`, `cache-control` et type par extension.

`npm run typecheck` et `npm test` passent avec une couverture à 100 %.

## Travail réalisé le 29 novembre 2026 — 2.7

Sur la branche `2.7/kernel-query-params-inject`, j'ai livré le kernel, les paramètres de requête et `inject()` :

- `packages/framework/src/http/query.ts` : `queryParams(search)` enveloppe `URLSearchParams` en objet figé (`get`, `getAll`, `has`, `int`, `toObject`). `int` utilise `Number` + `Number.isSafeInteger`, donc `12abc` retourne la valeur par défaut et non 12.
- `packages/framework/src/kernel/kernel.ts` : `createKernel({ config, middleware, database, disposables, createServer })` expose `boot`, `stop` et `handle`. `createHandler(table, config, globals)` est la partie pure et testable : elle résout le chemin, construit le `Context` (params, query, `ctx.url`, `route.name/version/pattern`, `allowedMethods`) et compose les middlewares globaux + ceux de la route. Pour 404, 405 et 400, les middlewares globaux s'exécutent quand même avec un contrôleur qui lève une `HttpError` (405 avec en-tête `Allow`).
- `stop(timeoutMs)` ferme le serveur, coupe les connexions inactives avec `closeIdleConnections`, force les connexions restantes avec `closeAllConnections` après le délai, puis ferme la base et dispose les ressources.
- `toRawRequest` dans `node-adapter.ts` convertit `IncomingMessage` en `RawRequest` (en-têtes en minuscules, tableaux joints, adresse IP du socket) ; `nodeServer` est la fabrique par défaut du kernel.
- `test/helpers/inject.ts` : `inject(kernel, req)` appelle `handle()` sans ouvrir de port et lit le corps sérialisé ou en flux.

Les tests prouvent l'ordre global → groupe externe → groupe interne → route via `inject()`, le format d'erreur unique pour 404/405/400, le démarrage sur un vrai serveur port 0, l'arrêt gracieux et l'arrêt forcé après délai. `npm run typecheck` et `npm test` passent avec une couverture à 100 %.

## Travail réalisé le 29 novembre 2026 — 2.5

Sur la branche `2.5/noms-url-et-versions`, j'ai implémenté les noms de routes, la génération d'URL et le versionnement :

- J'ai ajouté `packages/framework/src/routing/url.ts` : `buildUrl(table, name, values)` reconstruit l'URL à partir des segments compilés à `freeze()`. Les paramètres sont encodés avec `encodeURIComponent` (jamais `encodeURI`, qui laisse passer `/` et `?`), les fins de chemin `{path*}` encodent chaque segment mais gardent les séparateurs, et les suffixes (`{id}.json`) sont rattachés à la valeur.
- Les erreurs citent la route et le paramètre : nom inconnu, paramètre manquant ou vide lèvent une `RouteError` explicite.
- Le versionnement (`RTE-07`) : `version?: number | false` sur les routes et `version?: number` sur les groupes. Dans `freeze({ defaultVersion })`, la version la plus proche gagne : la route, puis le groupe le plus interne, puis la valeur par défaut de la configuration. Le chemin est préfixé par `/v{n}`, sauf pour `version: false` (routes de sondes comme `/health`). Les doublons de nom entre versions sont résolus par le préfixe de groupe (`as: "v2."`).
- `BuiltRoute` conserve `version` et `segments` pour que la génération applique exactement le même encodage que la résolution : l'aller-retour `resolve(buildUrl(...))` est vérifié en test, y compris avec une valeur contenant `a/b ?c`.

Les tests couvrent l'aller-retour, les cas d'erreur, la priorité route > groupe > défaut, le changement de version par défaut et les routes sans version. `npm run typecheck` et `npm test` passent avec une couverture à 100 %.

## Travail réalisé le 29 novembre 2026 — 2.1

Sur la branche `2.1/registre-route-et-groupes`, j'ai implémenté le registre statique de routes et les groupes imbriqués :

- J'ai ajouté `packages/framework/src/routing/route.ts` : `Route.get/post/put/patch/delete/head/options` enregistrent des brouillons et renvoient un builder chaînable avec `.name()` ; `Route.clear()` vide les brouillons et la pile de groupes ; `Route.freeze()` construit la table définitive (`routes`, arbre de résolution, index `byName`) et détecte les noms dupliqués avec une `RouteError` citant les deux routes.
- `Route.group({ prefix, as, middleware }, declare)` empile les options, exécute le callback et dépile dans un `finally`, de sorte qu'un groupe en échec ne fuit pas son préfixe.
- À la construction, les préfixes, middlewares et préfixes de nom se concatènent dans l'ordre de la pile (groupe externe → interne → route), et les barres obliques doubles ou finales sont normalisées.
- La table figée alimente directement l'arbre de résolution de 1.9 : `resolve(table.tree, ...)` retrouve les routes construites, avec leurs paramètres.

Les tests couvrent la déclaration fluide, le vidage du registre, trois niveaux de groupes imbriqués (chemin, ordre des middlewares vérifié via `compose`, nom final), les doublons de nom à `freeze()`, les routes anonymes et la normalisation des chemins. `npm run typecheck` et `npm test` passent avec une couverture à 100 %.

## Travail réalisé le 23 novembre 2026 — 1.5

Sur la branche `1.5/compilation-des-motifs`, j’ai implémenté la compilation des motifs de routes :

- J’ai ajouté `compilePattern(path)` dans `packages/framework/src/routing/pattern.ts`, qui découpe un chemin en segments typés : `static` pour les littéraux (y compris `:id`, qui n’est pas une syntaxe de paramètre), `param` pour `{nom}` et `{nom}.json` avec le suffixe conservé, et `rest` pour `{chemin*}` accepté uniquement en dernière position.
- J’ai fait lever une `RouteError` citant le chemin complet pour les paramètres dupliqués, vides ou mal formés.
- J’ai ignoré les segments vides, ce qui rend `/users/{id}/` équivalent à `/users/{id}`.
- J’ai exporté la fonction, le type `Segment` et `RouteError` depuis `packages/framework/src/index.ts`.

## Travail réalisé le 23 novembre 2026 — 1.9

Sur la branche `1.9/arbre-de-resolution-404-405`, j’ai construit l’arbre de résolution des routes avec les réponses 404 et 405 :

- J’ai ajouté `packages/framework/src/routing/tree.ts` : `RouteDefinition` associe une méthode, un chemin et un handler générique ; `createRouteTree()` et `insertRoute()` construisent un arbre par segment, avec les routes statiques dans une `Map` et les paramètres ainsi que la fin de chemin séparés. Les doublons de méthode sur un même chemin et les paramètres incompatibles lèvent une `RouteError`.
- J’ai ajouté `packages/framework/src/routing/resolve.ts` : les littéraux sont essayés avant les paramètres (les suffixes les plus longs d’abord, pour que `{id}.json` l’emporte sur `{id}`), puis la fin de chemin ; les paramètres sont décodés après découpage, donc `%2F` reste dans un seul segment ; un encodage invalide retourne `bad-request`, destiné à devenir une réponse 400 ; le résultat est une union `found`, `method-not-allowed`, `not-found` ou `bad-request` ; `HEAD` retombe sur la route `GET` et `Allow` inclut `HEAD` lorsque `GET` est disponible.
- J’ai exporté les types et fonctions publiques depuis `packages/framework/src/index.ts`.

Le typecheck passe avec `npm run typecheck`. J’ai aussi vérifié le comportement avec `npx tsx` : priorité statique, paramètres décodés, fin de chemin, 404, 405 avec `Allow`, `HEAD`, encodage invalide et doublon de route. Les tests Vitest seront ajoutés quand l’infrastructure `SET-03` sera disponible.

```bash
npm ci
npm run typecheck
npm test # commande actuellement factice, à remplacer par le ticket Vitest prévu dans le planning
```

## Travail réalisé le 19 novembre 2026

Sur la branche `1.2/contrat-context-controller-httpresponse`, j’ai défini le contrat HTTP du framework :

- J’ai ajouté les types dans `packages/framework/src/http/types.ts` : méthodes HTTP, paramètres de requête, configuration, utilisateur, fichiers, informations de route et corps de réponse.
- J’ai décrit `Context<P, B>` pour fournir les données de la requête au contrôleur et aux middlewares, avec une structure déclarée en lecture seule.
- J’ai défini `Controller<P, B>` comme une fonction qui reçoit un contexte et renvoie une `HttpResponse`, directement ou via une promesse.
- J’ai ajouté les fabriques dans `packages/framework/src/http/responses.ts` : `json()` renvoie une réponse JSON avec le statut `200` par défaut, `created()` renvoie `201` avec un en-tête `location`, et `noContent()` renvoie `204` sans corps.
- J’ai exporté les types et les fabriques depuis `packages/framework/src/index.ts`.
- J’ai complété la configuration TypeScript stricte pour typer `Buffer` et `Readable`, et contrôler les propriétés optionnelles ainsi que les accès par index.

Le typecheck passe avec `npm run typecheck`. La commande `npm test` est encore factice ; la suite de tests sera ajoutée dans un ticket ultérieur.

```bash
npm ci
npm run typecheck
npm test # commande actuellement factice, à remplacer par le ticket Vitest prévu dans le planning
```

## Travail réalisé le 23 novembre 2026 — 1.9

Sur la branche `1.9/arbre-de-resolution-404-405`, j’ai construit l’arbre de résolution des routes avec les réponses 404 et 405 :

- J’ai ajouté `packages/framework/src/routing/tree.ts` : `RouteDefinition` associe une méthode, un chemin et un handler générique ; `createRouteTree()` et `insertRoute()` construisent un arbre par segment, avec les routes statiques dans une `Map` et les paramètres ainsi que la fin de chemin séparés. Les doublons de méthode sur un même chemin et les paramètres incompatibles lèvent une `RouteError`.
- J’ai ajouté `packages/framework/src/routing/resolve.ts` : les littéraux sont essayés avant les paramètres, puis la fin de chemin ; les paramètres sont décodés après découpage, donc `%2F` reste dans un seul segment ; un encodage invalide retourne `bad-request`, destiné à devenir une réponse 400 ; le résultat est une union `found`, `method-not-allowed`, `not-found` ou `bad-request` ; `HEAD` retombe sur la route `GET` et `Allow` inclut `HEAD` lorsque `GET` est disponible.
- J’ai exporté les types et fonctions publiques depuis `packages/framework/src/index.ts`.

Le typecheck passe avec `npm run typecheck`. J’ai aussi vérifié le comportement avec `npx tsx` : priorité statique, paramètres décodés, fin de chemin, 404, 405 avec `Allow`, `HEAD`, encodage invalide et doublon de route. Les tests Vitest seront ajoutés quand l’infrastructure `SET-03` sera disponible.

```bash
npm ci
npm run typecheck
npm test # commande actuellement factice, à remplacer par le ticket Vitest prévu dans le planning
```

## Travail réalisé le 23 novembre 2026 — 1.9

Sur la branche `1.9/arbre-de-resolution-404-405`, j’ai construit l’arbre de résolution des routes avec les réponses 404 et 405 :

- J’ai ajouté `packages/framework/src/routing/tree.ts` : `RouteDefinition` associe une méthode, un chemin et un handler générique ; `createRouteTree()` et `insertRoute()` construisent un arbre par segment, avec les routes statiques dans une `Map` et les paramètres ainsi que la fin de chemin séparés. Les doublons de méthode sur un même chemin et les paramètres incompatibles lèvent une `RouteError`.
- J’ai ajouté `packages/framework/src/routing/resolve.ts` : les littéraux sont essayés avant les paramètres, puis la fin de chemin ; les paramètres sont décodés après découpage, donc `%2F` reste dans un seul segment ; un encodage invalide retourne `bad-request`, destiné à devenir une réponse 400 ; le résultat est une union `found`, `method-not-allowed`, `not-found` ou `bad-request` ; `HEAD` retombe sur la route `GET` et `Allow` inclut `HEAD` lorsque `GET` est disponible.
- J’ai exporté les types et fonctions publiques depuis `packages/framework/src/index.ts`.

Le typecheck passe avec `npm run typecheck`. J’ai aussi vérifié le comportement avec `npx tsx` : priorité statique, paramètres décodés, fin de chemin, 404, 405 avec `Allow`, `HEAD`, encodage invalide et doublon de route. Les tests Vitest seront ajoutés quand l’infrastructure `SET-03` sera disponible.

```bash
npm ci
npm run typecheck
npm test # commande actuellement factice, à remplacer par le ticket Vitest prévu dans le planning
```
