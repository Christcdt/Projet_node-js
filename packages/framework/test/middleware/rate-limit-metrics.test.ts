import { describe, expect, it } from "vitest";
import { json } from "../../src/http/responses.ts";
import type { Context, FrameworkConfig } from "../../src/http/types.ts";
import { compose } from "../../src/middleware/compose.ts";
import { rateLimit } from "../../src/middleware/rate-limit.ts";

const config = {
  api: { defaultVersion: 1 },
  rateLimit: { max: 1, windowMs: 60_000 },
  server: { trustProxy: false },
} as FrameworkConfig;

const context = (metrics?: Context["metrics"]): Context =>
  ({ ip: "192.0.2.1", path: "/v1/items", config, metrics }) as Context;

describe("rateLimit et métriques", () => {
  it("signale chaque 429 émis, et seulement les 429", async () => {
    let limited = 0;
    const middleware = rateLimit();
    const handler = compose([middleware], () => json({ ok: true }));
    const ctx = context({ rateLimited: () => { limited++; } });

    expect((await handler(ctx)).status).toBe(200);
    expect(limited).toBe(0);
    expect((await handler(ctx)).status).toBe(429);
    expect((await handler(ctx)).status).toBe(429);
    expect(limited).toBe(2);
    middleware.dispose();
  });

  it("répond 429 aussi sans métriques ou sans ce crochet", async () => {
    const middleware = rateLimit();
    const handler = compose([middleware], () => json({ ok: true }));
    await handler(context());
    expect((await handler(context())).status).toBe(429);
    expect((await handler(context({}))).status).toBe(429);
    middleware.dispose();
  });
});