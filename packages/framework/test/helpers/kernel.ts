import type { FrameworkConfig } from "../../src/config/types.ts";
import { createKernel } from "../../src/kernel/kernel.ts";
import type { Middleware } from "../../src/middleware/compose.ts";
import { errors } from "../../src/middleware/errors.ts"; // <-- IMPORT AJOUTÉ

const baseConfig: FrameworkConfig = {
  env: "test",
  server: { host: "127.0.0.1", port: 0, trustProxy: false },
  database: { url: "postgres://localhost:5432/test" },
  auth: { jwtSecret: "x".repeat(32), tokenTtlSeconds: 3600, bcryptCost: 4 },
  cors: { enabled: true, origins: ["http://localhost:3000"] },
  uploads: { dir: "/tmp", maxBytes: 1024 * 1024, allowedTypes: ["image/png"] },
  securityHeaders: {},
  rateLimit: { max: 100, windowMs: 60000 },
  body: { maxBytes: 1024 * 1024 },
  api: { defaultVersion: 1 },
};

export function testConfig(overrides: Partial<FrameworkConfig> = {}): FrameworkConfig {
  return {
    ...baseConfig,
    ...overrides,
    auth: { ...baseConfig.auth, ...(overrides.auth || {}) },
    server: { ...baseConfig.server, ...(overrides.server || {}) },
  };
}

export function testKernel(options: { config?: FrameworkConfig; middleware?: Middleware[] } = {}) {
  const kernel = createKernel({
    config: options.config || testConfig(),
    // On ajoute errors() au début pour qu'il intercepte les erreurs des autres middlewares
    middleware: [errors(), ...(options.middleware || [])],
    database: {
      connect: async () => {},
      close: async () => {},
      executor: () => ({ query: async () => ({ rows: [] }) })
    } as any,
  });
  
  return kernel;
}