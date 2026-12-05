import { defineConfig } from "@carnet/framework";

export default defineConfig({
  env: process.env.NODE_ENV ?? "development",
  server: {
    host: process.env.HOST,
    port: process.env.PORT,
    trustProxy: process.env.TRUST_PROXY ?? "false",
  },
  database: { url: process.env.DATABASE_URL },
  auth: {
    jwtSecret: process.env.JWT_SECRET, 
    tokenTtlSeconds: process.env.TOKEN_TTL ?? "3600",
    bcryptCost: process.env.BCRYPT_COST ?? "12",
  },
  cors: {
    enabled: process.env.CORS_ENABLED ?? "true",
    origins: process.env.CORS_ORIGINS,
  },
  uploads: {
    dir: process.env.UPLOADS_DIR ?? "uploads",
    maxBytes: process.env.UPLOADS_MAX_BYTES ?? "5242880",
    allowedTypes: process.env.UPLOADS_ALLOWED_TYPES ?? "image/jpeg,image/png",
  },
  securityHeaders: {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  },
  rateLimit: {
    max: process.env.RATE_LIMIT_MAX ?? "100",
    windowMs: process.env.RATE_LIMIT_WINDOW_MS ?? "60000",
  },
  body: { maxBytes: process.env.BODY_MAX_BYTES ?? "1048576" },
  api: { defaultVersion: process.env.API_DEFAULT_VERSION ?? "1" },
});
