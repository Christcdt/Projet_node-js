import { createDb } from "./db.ts";
import type { Db } from "./db.ts";
import type { Executor } from "./connection.ts";
import { QueryError } from "./table.ts";

export type TxClient = Readonly<{
  query(text: string, values: readonly unknown[]): Promise<{ rows: unknown[] }>;
  release(destroy?: boolean): void;
}>;

export type TxPool = Readonly<{
  connect(): Promise<TxClient>;
}>;

const executorOf = (client: TxClient): Executor => ({
  async query(text, values) {
    try {
      return await client.query(text, values);
    } catch (error) {
      throw new QueryError("Erreur d'exécution SQL", { cause: error });
    }
  },
});

const control = async (client: TxClient, command: "BEGIN" | "COMMIT"): Promise<void> => {
  try {
    await client.query(command, []);
  } catch (error) {
    throw new QueryError(`Transaction : échec de ${command}`, { cause: error });
  }
};

export async function transaction<T>(
  pool: TxPool,
  work: (tx: Db) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  let broken = false;
  let result: T;
  try {
    await control(client, "BEGIN");
    result = await work(createDb(executorOf(client)));
    await control(client, "COMMIT");
  } catch (error: unknown) {
    try {
      await client.query("ROLLBACK", []);
    } catch {
      broken = true; 
    }
    throw error;
  } finally {
    client.release(broken);
  }
  return result;
}
