import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { json } from "../src/http/responses.ts";
import type { FrameworkConfig } from "../src/http/types.ts";
import { createKernel } from "../src/kernel/kernel.ts";
import type { Kernel } from "../src/kernel/kernel.ts";
import { compression } from "../src/middleware/compression.ts";
import { errors } from "../src/middleware/errors.ts";
import { logger } from "../src/middleware/logger.ts";
import { rateLimit } from "../src/middleware/rate-limit.ts";
import { createMetrics } from "../src/metrics.ts";
import { Route } from "../src/routing/route.ts";

const config = {
  api: { defaultVersion: 1 },
  rateLimit: { max: 3, windowMs: 60_000 },
  server: { trustProxy: false },
} as FrameworkConfig;

describe("métriques alimentées par les middlewares, pas par les contrôleurs", () => {
  let kernel: Kernel | undefined;

  beforeEach(() => Route.clear());
  afterEach(async () => {
    await kernel?.stop();
    kernel = undefined;
  });

  const get = (k: Kernel, url: string, ip: string) =>
    k.handle({ method: "GET", url, headers: { "accept-encoding": "gzip" }, ip, body: Readable.from([]) });

  it("une rafale : statuts, 429, latence et octets compressés", async () => {
    Route.get("/big", () => json({ text: "x".repeat(5000) }));
    Route.get("/small", () => json({ ok: true }));
    const metrics = createMetrics();
    kernel = createKernel({
      config,
      metrics,
      middleware: [logger(() => undefined), errors(() => undefined), rateLimit(), compression()],
    });

    // Avant la rafale : rien.
    expect(metrics.snapshot().requests).toBe(0);

    // Une adresse envoie 5 requêtes : 3 passent, 2 reçoivent 429.
    const statuses: number[] = [];
    for (const url of ["/v1/small", "/v1/small", "/v1/big", "/v1/small", "/v1/small"]) {
      statuses.push((await get(kernel, url, "203.0.113.7")).status);
    }
    // Une autre adresse demande une route inconnue : 404 journalisé.
    statuses.push((await get(kernel, "/v1/missing", "203.0.113.8")).status);
    expect(statuses).toEqual([200, 200, 200, 429, 429, 404]);

    const snapshot = metrics.snapshot();
    expect(snapshot.requests).toBe(6);
    expect(snapshot.byStatus).toEqual({ 200: 3, 404: 1, 429: 2 });
    expect(snapshot.rateLimited).toBe(2);
    expect(snapshot.latencyMs.p95 >= snapshot.latencyMs.p50).toBe(true);
    expect(snapshot.latencyMs.p50 >= 0).toBe(true);
    // Seule la réponse de 5 Ko dépasse le seuil de 1 Ko : elle seule est comptée, et elle diminue.
    expect(snapshot.compression.raw >= 5000).toBe(true);
    expect(snapshot.compression.sent < snapshot.compression.raw).toBe(true);
    expect(snapshot.compression.saved).toBe(snapshot.compression.raw - snapshot.compression.sent);
  });
});