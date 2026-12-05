import type { Executor } from "./connection.ts";
import { select } from "./select.ts";
import type { SelectBuilder } from "./select.ts";
import type { BoundExecute } from "./rows.ts";
import type { TableDef } from "./table.ts";

/** SELECT API bound to one executor, shared by the pool database and transactions. */
export type Db = Executor & Readonly<{
  from<Name extends string, Cols extends readonly string[]>(
    table: TableDef<Name, Cols>
  ): SelectBuilder<Name, Cols, readonly Cols[number][], never, never, BoundExecute>;
}>;

export function createDb(executor: Executor): Db {
  return Object.freeze({
    query: (text: string, values: readonly unknown[]) => executor.query(text, values),
    from<Name extends string, Cols extends readonly string[]>(table: TableDef<Name, Cols>) {
      const columns: Cols[number][] = [];
      return select(table, columns, executor);
    },
  });
}
