import { afterEach, describe, expect, it, vi } from "vitest";
import { compose } from "../../src/middleware/compose.ts";
import {
  createRateLimiter,
  rateLimit,
} from "../../src/middleware/rate-limit.ts";
import type { Context, FrameworkConfig } from "../../src/http/types.ts";
import { json } from "../../src/http/responses.ts";
import { createKernel } from "../../src/kernel/kernel.ts";
import { Route } from "../../src/routing/route.ts";
import { Readable } from "node:stream";

const config = (max = 2, windowMs = 1500): FrameworkConfig =>
  ({
    api: { defaultVersion: 1 },
    rateLimit: { max, windowMs },
    server: { trustProxy: false },
  }) as FrameworkConfig;

const context = (
  ip = "192.0.2.1",
  path = "/v1/items",
  configValue = config(),
): Context => ({ ip, path, config: configValue }) as Context;

const handlerFor = (middleware: ReturnType<typeof rateLimit>) =>
  compose([middleware], () => json({ ok: true }));

afterEach(() => {
  vi.useRealTimers();
});

describe("createRateLimiter", () => {
  it("limite par IP et supprime la minuterie à la prochaine expiration", () => {
    vi.useFakeTimers();
    const limiter = createRateLimiter(2, 1000);

    expect(limiter.hit("192.0.2.1")).toEqual({ ok: true });
    expect(limiter.hit("192.0.2.1")).toEqual({ ok: true });
    expect(limiter.hit("192.0.2.2")).toEqual({ ok: true });
    expect(limiter.activeTimers()).toBe(2);
    expect(vi.getTimerCount()).toBe(2);

    vi.advanceTimersByTime(1000);

    expect(limiter.activeTimers()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(limiter.hit("192.0.2.1")).toEqual({ ok: true });
    limiter.dispose();
  });

  it("annule toutes les minuteries lors de dispose()", () => {
    vi.useFakeTimers();
    const limiter = createRateLimiter(1, 1000);
    limiter.hit("192.0.2.1");
    limiter.hit("192.0.2.2");

    limiter.dispose();

    expect(limiter.activeTimers()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("rejette toutes les requêtes quand la limite est nulle sans minuterie", () => {
    vi.useFakeTimers();
    const limiter = createRateLimiter(0, 1000);

    expect(limiter.hit("192.0.2.1")).toEqual({ ok: false, retryAfterMs: 1000 });
    expect(limiter.activeTimers()).toBe(0);
    limiter.dispose();
  });
});

describe("rateLimit middleware", () => {
  it("renvoie 429 avec Retry-After arrondi et accepte après la fenêtre", async () => {
    vi.useFakeTimers();
    const middleware = rateLimit();
    const handler = handlerFor(middleware);
    const ctx = context();

    expect((await handler(ctx)).status).toBe(200);
    vi.advanceTimersByTime(499);
    expect((await handler(ctx)).status).toBe(200);

    const limited = await handler(ctx);
    expect(limited.status).toBe(429);
    expect(limited.headers["Retry-After"]).toBe("2");

    vi.advanceTimersByTime(1001);
    expect((await handler(ctx)).status).toBe(200);
    middleware.dispose();
  });

  it("ignore les contextes skip et garde un quota par IP", async () => {
    vi.useFakeTimers();
    const middleware = rateLimit({ skip: (ctx) => ctx.path === "/health" });
    const handler = handlerFor(middleware);

    expect((await handler(context("192.0.2.1", "/health"))).status).toBe(200);
    expect((await handler(context("192.0.2.1", "/health"))).status).toBe(200);
    expect(middleware.activeTimers()).toBe(0);

    const configValue = config(1, 1000);
    expect((await handler(context("192.0.2.1", "/v1/items", configValue))).status).toBe(200);
    expect((await handler(context("192.0.2.2", "/v1/items", configValue))).status).toBe(200);
    expect((await handler(context("192.0.2.1", "/v1/items", configValue))).status).toBe(429);
    middleware.dispose();
  });

  it("lit X-Forwarded-For uniquement quand le proxy est déclaré fiable", async () => {
    vi.useFakeTimers();
    const middleware = rateLimit();
    const handler = handlerFor(middleware);
    const untrustedConfig = config(1, 1000);
    const trustedConfig = {
      ...untrustedConfig,
      server: { trustProxy: true },
    } as FrameworkConfig;
    const forwarded = (configValue: FrameworkConfig, client: string) =>
      ({
        ...context("10.0.0.1", "/v1/items", configValue),
        headers: { "x-forwarded-for": client },
      }) as Context;

    expect((await handler(forwarded(untrustedConfig, "198.51.100.1"))).status).toBe(200);
    expect((await handler(forwarded(untrustedConfig, "198.51.100.2"))).status).toBe(429);
    expect((await handler(forwarded(trustedConfig, "198.51.100.1"))).status).toBe(200);
    expect((await handler(forwarded(trustedConfig, "198.51.100.2"))).status).toBe(200);
    const noForwardedHeader = {
      ...context("10.0.0.1", "/v1/items", trustedConfig),
      headers: {},
    } as Context;
    const emptyForwardedHeader = {
      ...context("10.0.0.1", "/v1/items", trustedConfig),
      headers: { "x-forwarded-for": "  " },
    } as Context;
    expect((await handler(noForwardedHeader)).status).toBe(200);
    expect((await handler(emptyForwardedHeader)).status).toBe(429);
    middleware.dispose();
  });

  it("est disposé automatiquement par kernel.stop()", async () => {
    vi.useFakeTimers();
    Route.get("/ping", () => json({ ok: true }));
    const middleware = rateLimit();
    const kernel = createKernel({
      config: config(),
      middleware: [middleware],
    });

    await kernel.handle({
      method: "GET",
      url: "/v1/ping",
      headers: {},
      ip: "192.0.2.1",
      body: Readable.from([]),
    });
    expect(middleware.activeTimers()).toBe(1);

    await kernel.stop();

    expect(middleware.activeTimers()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
