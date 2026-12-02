import pg from "pg";
import { QueryError } from "./table.js";

const { Pool } = pg;

export type Executor = Readonly<{
  query(text: string, values: readonly unknown[]): Promise<{ rows: unknown[] }>;
}>;

export function postgres() {
  let pool: pg.Pool | undefined;

  return {
    async connect(url: string): Promise<void> {
      pool = new Pool({ connectionString: url, max: 10 });
      try {
        await pool.query("SELECT 1");
      } catch (error) {
        // Erreur du pilote jamais renvoyée telle quelle au client
        const message = error instanceof Error ? error.message : "Erreur inconnue";
        throw new QueryError(`Impossible de se connecter à la base de données : ${message}`);
      }
    },
    
    executor(): Executor {
      if (!pool) throw new QueryError("Base non connectée : appeler kernel.boot()");
      const p = pool;
      return {
        async query(text: string, values: readonly unknown[]) {
          try {
            return await p.query(text, [...values]);
          } catch (error) {
            // On relance avec une erreur interne pour le middleware d'erreur
            const message = error instanceof Error ? error.message : "Erreur inconnue";
            throw new QueryError(`Erreur d'exécution SQL : ${message}`);
          }
        },
      };
    },
    
    async close(): Promise<void> {
      await pool?.end();
      pool = undefined;
    },
  };
}