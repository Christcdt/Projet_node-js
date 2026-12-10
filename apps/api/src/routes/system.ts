import { Route } from "@carnet/framework";
import { auth, role } from "@carnet/framework/middlewares";
import { HEALTH_ROUTE, METRICS_ROUTE, systemControllers } from "../controllers/system.ts";
import { database, metrics } from "../kernel.ts";

const system = systemControllers(database, metrics);

// Hors version et hors limite de débit (isSystemRoute, utilisé par kernel.ts).
Route.get("/health", system.health, { version: false }).name(HEALTH_ROUTE);
Route.get("/metrics", system.metrics, { version: false, middleware: [auth(), role("admin")] })
  .name(METRICS_ROUTE);
