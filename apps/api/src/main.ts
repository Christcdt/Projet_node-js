import { kernel } from "./kernel.ts";
import "./routes/system.ts";
import "./routes/auth.ts";
import "./routes/journeys.ts";
import "./routes/comments.ts";

try {
  await kernel.boot();
} catch (error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Échec du démarrage de l’API : ${message}`);
  process.exit(1);
}

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => {
    void kernel.stop().then(
      () => {
        console.log("Arrêt propre de l’API.");
        process.exit(0);
      },
      (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`Échec de l’arrêt de l’API : ${message}`);
        process.exit(1);
      },
    );
  });
}
