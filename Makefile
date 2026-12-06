# Commandes de développement local : make dev, make seed, make check, make db-stop, make db-reset

DB_CONTAINER := carnet-db

.PHONY: dev seed check db db-stop db-reset

# Lance l'API en watch. Installe les dépendances, crée .env et démarre PostgreSQL si besoin.
dev: node_modules/.package-lock.json db
	npx tsx watch --env-file=.env apps/api/src/main.ts

# Charge les données de démonstration.
seed: node_modules/.package-lock.json db
	npx tsx --env-file=.env apps/api/src/seed.ts

# Typecheck, tests et build, comme la CI.
check: node_modules/.package-lock.json
	npm run check

# Réinstalle les dépendances quand package-lock.json change.
node_modules/.package-lock.json: package-lock.json
	npm ci

# Crée un .env de développement avec des secrets générés. Un .env existant n'est jamais écrasé.
.env:
	@pw=$$(openssl rand -hex 16); { \
		echo "PORT=3000"; \
		echo "POSTGRES_PASSWORD=$$pw"; \
		echo "DATABASE_URL=postgres://carnet:$$pw@127.0.0.1:5432/carnet"; \
		echo "JWT_SECRET=$$(openssl rand -base64 48)"; \
		echo "SEED_ADMIN_PASSWORD=$$(openssl rand -hex 12)"; \
		echo "SEED_USER_PASSWORD=$$(openssl rand -hex 12)"; \
		echo "SEED_SECOND_USER_PASSWORD=$$(openssl rand -hex 12)"; \
	} > .env
	@chmod 600 .env
	@echo ".env créé"

# Démarre PostgreSQL dans Docker (ou relance le conteneur existant) et attend qu'il soit prêt.
db: .env
	@grep -Eq '^POSTGRES_PASSWORD=[^[:space:]#]' .env ||{ echo "POSTGRES_PASSWORD manque dans .env : supprimer .env puis relancer make dev"; exit 1; }
	@docker start $(DB_CONTAINER) >/dev/null 2>&1 || docker run -d --name $(DB_CONTAINER) \
		-e POSTGRES_DB=carnet -e POSTGRES_USER=carnet \
		-e POSTGRES_PASSWORD="$$(grep '^POSTGRES_PASSWORD=' .env | cut -d= -f2-)" \
		-p 127.0.0.1:5432:5432 postgres:17-alpine >/dev/null
	@for i in $$(seq 30); do \
		docker exec $(DB_CONTAINER) pg_isready -h 127.0.0.1 -U carnet -d carnet >/dev/null 2>&1 && exit 0; \
		sleep 1; \
	done; echo "PostgreSQL ne répond pas : voir docker logs $(DB_CONTAINER)"; exit 1

# Arrête PostgreSQL en gardant ses données.
db-stop:
	docker stop $(DB_CONTAINER)

# Supprime PostgreSQL et ses données.
db-reset:
	docker rm -fv $(DB_CONTAINER)
