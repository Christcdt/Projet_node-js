import type { Executor } from "./connection.js";
import {
  QueryError,
  qualify,
  quoteIdentifier,
  assertOperator,
  type TableDef,
  type Operator,
} from "./table.js";

export type SelectBuilder<
  Name extends string,
  Cols extends readonly string[],
  Selected extends readonly Cols[number][]
> = Readonly<{
  where(col: Cols[number], op: Operator, value?: unknown): SelectBuilder<Name, Cols, Selected>;
  orderBy(col: Cols[number], dir?: "asc" | "desc"): SelectBuilder<Name, Cols, Selected>;
  limit(n: number): SelectBuilder<Name, Cols, Selected>;
  offset(n: number): SelectBuilder<Name, Cols, Selected>;
  toSQL(): { text: string; values: readonly unknown[] };
  execute(executor: Executor): Promise<{ rows: unknown[] }>;
}>;

type Condition = Readonly<{ col: string; op: Operator; value: unknown }>;
type Ordering = Readonly<{ col: string; dir: "asc" | "desc" }>;
type BuilderState = Readonly<{
  conditions: readonly Condition[];
  orders: readonly Ordering[];
  limit: number | undefined;
  offset: number | undefined;
}>;

const snapshotValue = (value: unknown): unknown =>
  Array.isArray(value) ? Object.freeze([...value]) : value;

export function select<
  Name extends string,
  Cols extends readonly string[],
  Selected extends readonly Cols[number][]
>(
  t: TableDef<Name, Cols>,
  columns: Selected
): SelectBuilder<Name, Cols, Selected> {
  for (const column of columns) {
    if (!t.columns.includes(column)) {
      throw new QueryError(`Colonne inconnue « ${column} » sur ${t.name}`);
    }
  }

  const selectedColumns = Object.freeze([...columns]);

  const makeBuilder = (state: BuilderState): SelectBuilder<Name, Cols, Selected> => {
    const toSQL = (): { text: string; values: readonly unknown[] } => {
      const values: unknown[] = [];
      const selectList = selectedColumns.map(quoteIdentifier).join(", ");
      const whereParts: string[] = [];

      for (const condition of state.conditions) {
        const col = qualify(t, condition.col as Cols[number]);
        if (condition.op === "is null" || condition.op === "is not null") {
          whereParts.push(`${col} ${condition.op.toUpperCase()}`);
        } else if (condition.op === "in") {
          if (!Array.isArray(condition.value) || condition.value.length === 0) {
            throw new QueryError("IN attend un tableau non vide");
          }
          const placeholders = condition.value.map((value) => {
            values.push(value);
            return `$${values.length}`;
          });
          whereParts.push(`${col} IN (${placeholders.join(", ")})`);
        } else if (condition.op === "matches") {
          values.push(condition.value);
          whereParts.push(`${col} @@ plainto_tsquery('french', $${values.length})`);
        } else {
          values.push(condition.value);
          whereParts.push(`${col} ${condition.op.toUpperCase()} $${values.length}`);
        }
      }

      const orderParts = state.orders.map((order) => {
        const col = qualify(t, order.col as Cols[number]);
        return `${col} ${order.dir.toUpperCase()}`;
      });

      let text = `SELECT ${selectList} FROM ${quoteIdentifier(t.name)}`;
      if (whereParts.length > 0) text += ` WHERE ${whereParts.join(" AND ")}`;
      if (orderParts.length > 0) text += ` ORDER BY ${orderParts.join(", ")}`;
      if (state.limit !== undefined) {
        values.push(state.limit);
        text += ` LIMIT $${values.length}`;
      }
      if (state.offset !== undefined) {
        values.push(state.offset);
        text += ` OFFSET $${values.length}`;
      }

      return { text, values };
    };

    return Object.freeze({
      where(col, op, value) {
        if (!t.columns.includes(col)) {
          throw new QueryError(`Colonne inconnue « ${col} » sur ${t.name}`);
        }
        assertOperator(op);
        return makeBuilder({
          ...state,
          conditions: [...state.conditions, { col, op, value: snapshotValue(value) }],
        });
      },
      orderBy(col, dir = "asc") {
        if (!t.columns.includes(col)) throw new QueryError(`Colonne inconnue « ${col} » sur ${t.name}`);
        if (dir !== "asc" && dir !== "desc") {
          throw new QueryError("Direction de tri non autorisée");
        }
        return makeBuilder({ ...state, orders: [...state.orders, { col, dir }] });
      },
      limit(n) {
        if (!Number.isSafeInteger(n) || n < 0) throw new QueryError("limit invalide");
        return makeBuilder({ ...state, limit: n });
      },
      offset(n) {
        if (!Number.isSafeInteger(n) || n < 0) throw new QueryError("offset invalide");
        return makeBuilder({ ...state, offset: n });
      },
      toSQL,
      async execute(executor) {
        const { text, values } = toSQL();
        return executor.query(text, values);
      },
    });
  };

  return makeBuilder({ conditions: [], orders: [], limit: undefined, offset: undefined });
}
