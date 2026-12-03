export type FrameworkConfig = Readonly<{
  env: "development" | "production" | "test";
  server: Readonly<{ host: string; port: number; trustProxy: boolean }>;
  database: Readonly<{ url: string }>;
  auth: Readonly<{ jwtSecret: string; tokenTtlSeconds: number; bcryptCost: number }>;
  cors: Readonly<{ enabled: boolean; origins: readonly string[] }>;
  uploads: Readonly<{ dir: string; maxBytes: number; allowedTypes: readonly string[] }>;
  securityHeaders: Readonly<Record<string, string>>;
  rateLimit: Readonly<{ max: number; windowMs: number }>;
  body: Readonly<{ maxBytes: number }>;
  api: Readonly<{ defaultVersion: number }>;
}>;
