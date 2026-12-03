import { json, Route } from "@carnet/framework";

Route.get("/health", () => json({ status: "ok" }), { version: false })
  .name("system.health");
