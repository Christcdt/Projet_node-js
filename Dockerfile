FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/framework/package.json packages/framework/
COPY apps/api/package.json apps/api/
RUN npm ci
COPY . .
RUN npm run typecheck && npm run build

FROM node:22-alpine
ENV NODE_ENV=production PORT=3000 UPLOADS_DIR=/data/uploads
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/framework/package.json packages/framework/
COPY apps/api/package.json apps/api/
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY apps/api/migrations ./migrations
RUN mkdir -p /data/uploads && chown -R node:node /data
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/health || exit 1
CMD ["node", "dist/main.js"]
