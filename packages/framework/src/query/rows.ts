import type { Schema } from "../validation/core.ts";
import type { Executor } from "./connection.ts";
import { QueryError } from "./table.ts";

type Sql = Readonly<{ text: string; values: readonly unknown[] }>;

export type Execute = {
  (executor: Executor): Promise<{ rows: unknown[] }>;
  <T>(executor: Executor, schema: Schema<T>): Promise<T[]>;
};

export type BoundExecute = {
  (): Promise<{ rows: unknown[] }>;
  <T>(schema: Schema<T>): Promise<T[]>;
};

const executeRows = async (
  toSQL: () => Sql,
  executor: Executor,
  schema?: Schema<unknown>
): Promise<{ rows: unknown[] } | unknown[]> => {
  const { text, values } = toSQL();
  const result = await executor.query(text, values);
  if (schema === undefined) return result;
  return result.rows.map((row, index) => {
    const parsed = schema.safeParse(row);
    if (!parsed.ok) {
      const details = parsed.issues
        .map((issue) => `${issue.path === "" ? "(ligne)" : issue.path} : ${issue.message}`)
        .join(" ; ");
      throw new QueryError(`Ligne ${index} invalide : ${details}`);
    }
    return parsed.value;
  });
};

export function executeWith(toSQL: () => Sql): Execute {
  function execute(executor: Executor): Promise<{ rows: unknown[] }>;
  function execute<T>(executor: Executor, schema: Schema<T>): Promise<T[]>;
  async function execute(executor: Executor, schema?: Schema<unknown>) {
    return executeRows(toSQL, executor, schema);
  }
  return execute;
}

export function executeWithExecutor(toSQL: () => Sql, executor: Executor): BoundExecute {
  function execute(): Promise<{ rows: unknown[] }>;
  function execute<T>(schema: Schema<T>): Promise<T[]>;
  async function execute(schema?: Schema<unknown>) {
    return executeRows(toSQL, executor, schema);
  }
  return execute;
}
