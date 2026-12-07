# Carnet de voyage — framework Node.js maison

API d'un carnet de voyage construite sur un framework HTTP écrit from scratch
(TypeScript strict, sans Express).

- `packages/framework/` : le framework
- `apps/api/` : l'API (routes, migrations SQL, données de démo)

## Lancer le projet

Il faut Node.js 22 ou plus, Docker et `make`.

```bash
make dev
```

La première fois, cette commande installe les dépendances, crée un fichier `.env` avec des secrets générés, démarre PostgreSQL dans Docker, puis lance l'API. Les migrations s'appliquent au démarrage.

```bash
curl http://127.0.0.1:3000/health   # {"status":"ok"}
```

`Ctrl+C` arrête l'API.

## Commandes

| Commande | Effet |
| --- | --- |
| `make dev` | Lance l'API (et prépare tout ce qui manque) |
| `make seed` | Charge les données de démo : comptes `admin@carnet.test`, `alice@carnet.test`, `noe@carnet.test` et quelques carnets |
| `make check` | Typecheck, tests et build, comme la CI : à lancer avant une PR |
| `make db-stop` | Arrête PostgreSQL en gardant les données |
| `make db-reset` | Supprime PostgreSQL et ses données |

Si tu supprimes `.env`, lance aussi `make db-reset` : la base garde l'ancien mot de passe.
