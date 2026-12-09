import type { Metrics } from "./http/types.ts";

export type MetricsSnapshot = Readonly<{
  requests: number;
  byStatus: Readonly<Record<string, number>>;
  rateLimited: number;
  latencyMs: Readonly<{ p50: number; p95: number }>;
  compression: Readonly<{ raw: number; sent: number; saved: number }>;
}>;

// Les crochets que les middlewares appellent (journal, compression, limite de débit),
// plus snapshot() pour lire l'état. Assignable à `Metrics` : on le passe tel quel au kernel.
export type MetricsCollector = Required<Metrics> & Readonly<{ snapshot(): MetricsSnapshot }>;

// Rang le plus proche : le plus petit résultat qui couvre au moins p % des mesures.
const percentile = (values: readonly number[], p: number): number => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(1, Math.ceil(p * sorted.length)) - 1]!;
};

// `window` : nombre de dernières durées gardées pour p50 et p95. La mémoire reste bornée.
export function createMetrics(window = 1000): MetricsCollector {
  if (!Number.isSafeInteger(window) || window < 1) {
    throw new RangeError("La fenêtre de latence doit être un entier d'au moins 1");
  }
  let durations: readonly number[] = [];
  const byStatus = new Map<number, number>();
  const bytes = { raw: 0, sent: 0 };
  let rateLimited = 0;

  return {
    request(ms, status) {
      durations = [...durations.slice(-(window - 1)), ms];
      byStatus.set(status, (byStatus.get(status) ?? 0) + 1);
    },
    compressed(raw, sent) {
      bytes.raw += raw;
      bytes.sent += sent;
    },
    rateLimited() {
      rateLimited += 1;
    },
    snapshot: () => ({
      requests: [...byStatus.values()].reduce((total, count) => total + count, 0),
      byStatus: Object.fromEntries(byStatus),
      rateLimited,
      latencyMs: { p50: percentile(durations, 0.5), p95: percentile(durations, 0.95) },
      compression: { raw: bytes.raw, sent: bytes.sent, saved: bytes.raw - bytes.sent },
    }),
  };
}