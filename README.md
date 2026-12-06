# Carnet de voyage — framework Node.js maison

API d'un carnet de voyage construite sur un framework HTTP écrit from scratch
(TypeScript strict, sans Express). Le dépôt est un monorepo :

- `packages/framework/` — le framework : routage versionné, middlewares, validation, Query Builder PostgreSQL, fichiers, auth JWT.
- `apps/api/` — l'application métier : configuration, routes, migrations SQL dans `apps/api/migrations/`.

## Prérequis

- **Node.js ≥ 20** et **PostgreSQL** en local (ou le `docker-compose.yml` du dépôt, qui fournit une base).

## Démarrer en local

```bash
npm install                      # installe les dépendances (workspaces)
cp .env.example .env             # puis remplir DATABASE_URL et JWT_SECRET
npm run dev                      # lance l'API en watch ; les migrations SQL s'appliquent au démarrage
```

`DATABASE_URL` pointe vers ta base locale, par exemple `postgres://user:mdp@localhost:5432/carnet`.
Les données de démonstration (comptes de test) se chargent avec `npx tsx apps/api/src/seed.ts`.

Endpoints exposés : `GET /health` (non versionné) puis `GET /v1/journeys`, `GET /v1|v2/journeys/{id}`, `POST /v1/journeys`, `PATCH|DELETE /v1/journeys/{id}`. Les routes protégées attendent `Authorization: Bearer <jeton>`.

## Vérifier son travail

```bash
npm run typecheck   # contrôle TypeScript strict, doit être propre
npm test            # la suite complète ; la couverture doit rester à 100 % (seuil bloquant)
npm run check       # typecheck + tests + build, avant d'ouvrir une PR
```

# Workflow
## Branch

Chaque développeur devra respecter la convention de nommage suivante lors de la création de ses branches pour faciliter le suivi :

```bash
<numero-de-la-branche>/<nom-de-la-branche>
```
Exemple : `1.1/monorepo-et-typescript-strict`


## Vérification avant commit

Le contrôle des types TypeScript se lance avec :

```bash
npm run typecheck
```
Le développeur devra également mettre à jour son .md avec les mises à jour apportées à son code pour l'expliquer aux autres développeurs.

## Review

Chaque développeur devra faire une revue de code des autres branches afin d'assurer une bonne compréhension de l'ensemble du projet en vue de la soutenance.
Les développeurs devront donc utiliser l'interface de review sur GitHub pour y déposer des commentaires s'il a des remarques, des questions ou des suggestions sur le travail effectué.
Si la PR est validé, alors le développeur devra approuver la PR.

## Merge

Lorsque la PR est validée et approuvée par tous les développeurs, le développeur qui a créé la PR peut alors fusionner sa branche dans la branche principale (main).

## Production

### Budget et provisionnement (OPS-03)

Le VPS et le domaine restent à acheter et configurer. Option de budget retenue pour le déploiement : OVHcloud VPS-1, 2 vCores, 4 Go de RAM et 40 Go NVMe, affiché à 3,81 € HT (4,57 € TTC) par mois ; un nom en `.fr` chez OVHcloud est affiché à 4,99 € HT (5,99 € TTC) la première année, puis 7,79 € HT (9,35 € TTC) par an au renouvellement. Tarifs consultés le 5 décembre 2026 : [VPS OVHcloud](https://www.ovhcloud.com/fr/vps/configurator/) et [domaine .fr OVHcloud](https://www.ovhcloud.com/fr/domains/tld/fr/).

Le budget prévisionnel TTC est donc de `4,57 € × nombre de mois facturés + 5,99 €` pour la première année du domaine. Ajouter 9,35 € par année de renouvellement du domaine si la période entre son achat et la fin de disponibilité dépasse un an. Avant l'achat, relever la date de soutenance et programmer le renouvellement du VPS et du domaine au moins un mois après cette date. Vérifier les prix au panier avant paiement.

### Mise en ligne

1. Créer le VPS et un nom de domaine ou sous-domaine. Dans la zone DNS, créer un enregistrement A pour le domaine de l'API qui pointe vers l'IP publique du VPS. Renseigner exactement ce nom dans `DOMAIN` du fichier `.env`.
2. Installer Docker Engine et le plugin Docker Compose en suivant la [documentation officielle Docker](https://docs.docker.com/engine/install/) pour la distribution du VPS, puis activer le démarrage automatique :

   ```sh
   sudo systemctl enable --now docker
   ```

3. N'autoriser que SSH (port 22), HTTP (80) et HTTPS (443) en entrée dans le pare-feu. Avec UFW :

   ```sh
   sudo ufw default deny incoming
   sudo ufw allow OpenSSH
   sudo ufw allow 80/tcp
   sudo ufw allow 443/tcp
   sudo ufw enable
   ```

   Aucun port PostgreSQL ni API n'est publié par Compose ; seuls les ports HTTP et HTTPS de Caddy sont publiés.

4. Cloner le dépôt sur le VPS, créer le fichier d'environnement et limiter sa lecture :

   ```sh
   git clone https://github.com/Christcdt/Projet_node-js.git carnet
   cd carnet
   cp .env.example .env
   chmod 600 .env
   ```

   Remplir `DOMAIN`, `POSTGRES_PASSWORD` et `JWT_SECRET` dans `.env`. Générer le mot de passe PostgreSQL avec `openssl rand -hex 32` (format compatible avec l'URL de connexion) et le secret JWT avec `openssl rand -base64 48`. Ne jamais committer `.env`.

5. Construire et démarrer les services en attendant leur état prêt :

   ```sh
   docker compose up -d --build --wait
   docker compose ps
   ```

   Vérifier depuis un autre poste que `curl -fsS https://<DOMAIN>/health` renvoie le statut `ok`. `docker compose up --wait` attend PostgreSQL et l'API en état sain, et Caddy démarré.

6. Tester le redémarrage complet : noter un carnet et un téléversement existants, lancer `sudo reboot`, puis vérifier à nouveau `/health` en HTTPS et la présence de ces données. Elles doivent rester disponibles sans commande manuelle de redémarrage des services. Docker redémarre les trois services grâce à `restart: unless-stopped`.

À compléter après provisionnement : fournisseur et référence du VPS, domaine retenu, IP publique, date d'achat, date d'échéance après la soutenance, coût réellement payé et date du rappel de renouvellement. Le redémarrage et la conservation des données restent à vérifier sur le serveur réel.

## Règles métier

### Visibilité des carnets (JRN-04, JRN-05)

- Un carnet **privé d'une autre personne** répond **404** sur tous ses endpoints (`GET`, `PATCH`, `DELETE`), comme un carnet inexistant : l'API ne fuite jamais l'existence d'un carnet privé.
- Un carnet **visible mais dont je ne suis pas l'autrice** répond **403** sur `PATCH` et `DELETE` (modification/suppression réservées à la propriétaire).
- La propriétaire obtient **204** après une mise à jour ou une suppression réussie.
