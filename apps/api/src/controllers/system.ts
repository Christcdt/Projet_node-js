import { json } from "@carnet/framework";
import type { Context, Controller, Executor, MetricsSnapshot } from "@carnet/framework";

export const HEALTH_ROUTE = "system.health";

// /health ne doit jamais être limité : une rafale ne doit pas rendre le conteneur « unhealthy ».
export const isHealthRoute = (ctx: Context): boolean => ctx.route.name === HEALTH_ROUTE;

type Options = Readonly<{ healthTimeoutMs?: number }>;

// Fabrique des contrôleurs d'état : l'application passe la vraie base et le vrai collecteur,
// les tests passent des faux.
export function systemControllers(
  db: Executor,
  metrics: Readonly<{ snapshot(): MetricsSnapshot }>,
  { healthTimeoutMs = 2000 }: Options = {},
) {
  const ping = async (): Promise<boolean> => {
    await db.query("SELECT 1", []);
    return true;
  };

  // La base répond-elle ? Une base arrêtée ou bloquée ne doit jamais bloquer /health.
  const databaseUp = async (): Promise<boolean> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), healthTimeoutMs);
    });
    try {
      return await Promise.race([ping().catch(() => false), timeout]);
    } finally {
      clearTimeout(timer);
    }
  };

  const health: Controller = async () => {
    const up = await databaseUp();
    // Aucun détail d'erreur : /health est public.
    return json({ status: up ? "ok" : "unavailable", db: up ? "up" : "down" }, up ? 200 : 503);
  };

  const metricsController: Controller = () => json(metrics.snapshot());

  return { health, metrics: metricsController };
}