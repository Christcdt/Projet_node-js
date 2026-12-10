import { describe, expect, it } from "vitest";
import type { Metrics } from "../src/http/types.ts";
import { createMetrics } from "../src/metrics.ts";

describe("createMetrics", () => {
  it("renvoie un état vide avant la première requête", () => {
    expect(createMetrics().snapshot()).toEqual({
      requests: 0,
      byStatus: {},
      rateLimited: 0,
      latencyMs: { p50: 0, p95: 0 },
      compression: { raw: 0, sent: 0, saved: 0 },
    });
  });

  it("compte les requêtes par statut et calcule p50 et p95 (rang le plus proche)", () => {
    const metrics = createMetrics();
    metrics.request(30, 200);
    metrics.request(10, 200);
    metrics.request(20, 404);
    const snapshot = metrics.snapshot();
    expect(snapshot.requests).toBe(3);
    expect(snapshot.byStatus).toEqual({ 200: 2, 404: 1 });
    expect(snapshot.latencyMs).toEqual({ p50: 20, p95: 30 });
  });

  it("p50 et p95 sur 100 mesures", () => {
    const metrics = createMetrics();
    for (let ms = 100; ms >= 1; ms--) metrics.request(ms, 200);
    expect(metrics.snapshot().latencyMs).toEqual({ p50: 50, p95: 95 });
  });

  it("ne garde que les dernières durées de la fenêtre, mais compte toutes les requêtes", () => {
    const metrics = createMetrics(3);
    for (const ms of [1000, 1, 2, 3, 4]) metrics.request(ms, 200);
    const snapshot = metrics.snapshot();
    expect(snapshot.requests).toBe(5);
    // Fenêtre [2, 3, 4] : la mesure aberrante de 1000 ms est sortie.
    expect(snapshot.latencyMs).toEqual({ p50: 3, p95: 4 });
  });

  it("additionne les octets avant et après compression", () => {
    const metrics = createMetrics();
    metrics.compressed(1000, 300);
    metrics.compressed(500, 200);
    expect(metrics.snapshot().compression).toEqual({ raw: 1500, sent: 500, saved: 1000 });
  });

  it("compte les 429 émis par la limite de débit", () => {
    const metrics = createMetrics();
    metrics.rateLimited();
    metrics.rateLimited();
    expect(metrics.snapshot().rateLimited).toBe(2);
  });

  it("chaque snapshot est une copie : un ancien snapshot ne change pas", () => {
    const metrics = createMetrics();
    const before = metrics.snapshot();
    metrics.request(5, 200);
    expect(before.requests).toBe(0);
    expect(metrics.snapshot().requests).toBe(1);
  });

  it("refuse une fenêtre invalide", () => {
    for (const window of [0, -1, 1.5, Number.NaN]) {
      expect(() => createMetrics(window)).toThrow(RangeError);
    }
  });

  it("se passe tel quel au kernel : il est assignable à Metrics", () => {
    const hooks: Metrics = createMetrics();
    expect(typeof hooks.request).toBe("function");
  });
});