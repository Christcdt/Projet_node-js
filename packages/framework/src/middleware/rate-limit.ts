import { errorBody } from "../http/errors.ts";
import { json } from "../http/responses.ts";
import type { Context, FrameworkConfig, HttpResponse } from "../http/types.ts";
import type { Next } from "./compose.ts";

export type RateLimiter = Readonly<{
  hit(ip: string): { ok: true } | { ok: false; retryAfterMs: number };
  dispose(): void;
  activeTimers(): number;
}>;

export type RateLimitOptions = Readonly<{
  skip?: (ctx: Context) => boolean;
  now?: () => number;
}>;

export type RateLimitMiddleware = ((
  ctx: Context,
  next: Next,
) => HttpResponse | Promise<HttpResponse>) & {
  dispose(): void;
  activeTimers(): number;
};

export function createRateLimiter(
  max: number,
  windowMs: number,
  now: () => number = Date.now,
): RateLimiter {
  const hits = new Map<string, number[]>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();

  const alive = (ip: string, t: number): number[] =>
    (hits.get(ip) ?? [])
      .filter((hit) => t - hit < windowMs)
      .sort((a, b) => a - b);

  const schedule = (ip: string, oldest: number, t: number): void => {
    if (timers.has(ip)) return;
    const delay = Math.max(0, oldest + windowMs - t);
    timers.set(ip, setTimeout(() => expire(ip), delay));
  };

  const expire = (ip: string): void => {
    timers.delete(ip);
    const t = now();
    const remaining = alive(ip, t);
    const oldest = remaining[0];
    if (oldest === undefined) {
      hits.delete(ip);
      return;
    }
    hits.set(ip, remaining);
    schedule(ip, oldest, t);
  };

  const hit = (
    ip: string,
  ): { ok: true } | { ok: false; retryAfterMs: number } => {
    const t = now();
    const current = alive(ip, t);
    const oldest = current[0];

    if (current.length >= max) {
      hits.set(ip, current);
      if (oldest !== undefined) schedule(ip, oldest, t);
      return {
        ok: false,
        retryAfterMs: (oldest ?? t) + windowMs - t,
      };
    }

    const updated = [...current, t].sort((a, b) => a - b);
    hits.set(ip, updated);
    schedule(ip, updated[0]!, t);
    return { ok: true };
  };

  const dispose = (): void => {
    timers.forEach((timer) => clearTimeout(timer));
    timers.clear();
    hits.clear();
  };

  return { hit, dispose, activeTimers: () => timers.size };
}

const tooManyRequests = (retryAfterMs: number): HttpResponse => ({
  ...json(errorBody("RATE_LIMIT_EXCEEDED", "Trop de requêtes"), 429),
  headers: { "Retry-After": String(Math.ceil(retryAfterMs / 1000)) },
});

const clientIp = (ctx: Context): string => {
  if (!ctx.config.server.trustProxy) return ctx.ip;
  const forwardedFor = Object.entries(ctx.headers).find(
    ([name]) => name.toLowerCase() === "x-forwarded-for",
  )?.[1];
  return forwardedFor?.split(",", 1)[0]?.trim() || ctx.ip;
};

export function rateLimit(options: RateLimitOptions = {}): RateLimitMiddleware {
  const now = options.now ?? Date.now;
  let byConfig = new WeakMap<FrameworkConfig, RateLimiter>();
  const limiters = new Set<RateLimiter>();

  const limiterFor = (config: FrameworkConfig): RateLimiter => {
    let limiter = byConfig.get(config);
    if (limiter === undefined) {
      limiter = createRateLimiter(
        config.rateLimit.max,
        config.rateLimit.windowMs,
        now,
      );
      byConfig.set(config, limiter);
      limiters.add(limiter);
    }
    return limiter;
  };

  const middleware = ((ctx, next) => {
    if (options.skip?.(ctx)) return next();

    const result = limiterFor(ctx.config).hit(clientIp(ctx));
    if (result.ok) return next();
    ctx.metrics?.rateLimited?.();
    return tooManyRequests(result.retryAfterMs);
  }) as RateLimitMiddleware;

  middleware.dispose = (): void => {
    limiters.forEach((limiter) => limiter.dispose());
    limiters.clear();
    byConfig = new WeakMap<FrameworkConfig, RateLimiter>();
  };
  middleware.activeTimers = (): number =>
    [...limiters].reduce((count, limiter) => count + limiter.activeTimers(), 0);

  return middleware;
}
