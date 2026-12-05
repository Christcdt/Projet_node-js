import type pg from "pg";
import { QueryError } from "./table.ts";
import { transaction } from "./transaction.ts";
import { createDb } from "./db.ts";
import type { Db } from "./db.ts";
import { migrate as applyMigrations } from "./migrate.ts";

export type Executor = Readonly<{
  query(text: string, values: readonly unknown[]): Promise<{ rows: unknown[] }>;
}>;

const endPool = async (pool: pg.Pool): Promise<void> => {
  try {
    await pool.end();
  } catch (error) {
    throw new QueryError("Impossible de fermer la connexion à la base de données", { cause: error });
  }
};

export function postgres() {
  let pool: pg.Pool | undefined;

  const queryOnPool = async (
    currentPool: pg.Pool,
    text: string,
    values: readonly unknown[]
  ): Promise<{ rows: unknown[] }> => {
    try {
      return await currentPool.query(text, [...values]);
    } catch (error) {
      throw new QueryError("Erreur d'exécution SQL", { cause: error });
    }
  };

  const queryExecutor: Executor = {
    async query(text: string, values: readonly unknown[]) {
      const currentPool = pool;
      if (!currentPool) throw new QueryError("Base non connectée : appeler kernel.boot()");
      return queryOnPool(currentPool, text, values);
    },
  };
  const database = createDb(queryExecutor);

  const transactionOnPool = async <T>(work: (tx: Db) => Promise<T>): Promise<T> => {
    if (!pool) throw new QueryError("Base non connectée : appeler kernel.boot()");
    const p = pool;
    return transaction(
      {
        async connect() {
          const client = await p.connect();
          return {
            query: (text: string, values: readonly unknown[]) => client.query(text, [...values]),
            release: (destroy?: boolean) => client.release(destroy),
          };
        },
      },
      work
    );
  };

  const migrationDb = {
    query: (text: string, values: readonly unknown[]) => database.query(text, values),
    transaction: transactionOnPool,
  };

  return {
    ...database,
    async connect(url: string): Promise<void> {
      const previousPool = pool;
      pool = undefined;
      if (previousPool) await endPool(previousPool);
      const { default: pgModule } = await import("pg");
      const { Pool } = pgModule;
      pool = new Pool({ connectionString: url, max: 10 });
      const currentPool = pool;
      try {
        await currentPool.query("SELECT 1");
      } catch (error) {
        pool = undefined;
        try {
          await currentPool.end();
        } catch {
          // La cause originale est conservée pour les logs, sans détail pilote côté client.
        }
        throw new QueryError("Impossible de se connecter à la base de données", { cause: error });
      }
    },
    
    executor(): Executor {
      if (!pool) throw new QueryError("Base non connectée : appeler kernel.boot()");
      const currentPool = pool;
      return {
        query: (text, values) => queryOnPool(currentPool, text, values),
      };
    },
    
    // Une transaction sur un client dédié du pool : BEGIN, travail, COMMIT, ou ROLLBACK.
    transaction: transactionOnPool,

    migrate(directory: string): Promise<readonly string[]> {
      return applyMigrations(migrationDb, directory);
    },

    async close(): Promise<void> {
      const currentPool = pool;
      if (!currentPool) return;
      await endPool(currentPool);
      if (pool === currentPool) pool = undefined;
    },
  };
}
