import type { Executor } from "./connection.ts";
import { compileConditions, snapshotValue } from "./conditions.ts";
import type { Condition } from "./conditions.ts";
import { QueryError, assertOperator, qualify, quoteIdentifier } from "./table.ts";
import type { Operator, TableDef } from "./table.ts";

type Sql = { text: string; values: readonly unknown[] };
type Assignments<Cols extends readonly string[]> = Readonly<Partial<Record<Cols[number], unknown>>>;

// Expression typée pour les mises à jour relatives : "position" = "position" + $n.
// Pas de SQL brut : la colonne est vérifiée par set(), le nombre est lié comme une valeur.
export class Increment {
  readonly column: string;
  readonly amount: number;

  constructor(column: string, amount: number) {
    this.column = column;
    this.amount = amount;
  }
}

export function increment(column: string, amount: number): Increment {
  if (!Number.isFinite(amount)) throw new QueryError("increment attend un nombre fini");
  return new Increment(column, amount);
}

export type InsertBuilder<Name extends string, Cols extends readonly string[]> = Readonly<{
  values(row: Assignments<Cols>): InsertBuilder<Name, Cols>;
  returning(...columns: readonly Cols[number][]): InsertBuilder<Name, Cols>;
  toSQL(): Sql;
  execute(executor: Executor): Promise<{ rows: unknown[] }>;
}>;

export type UpdateBuilder<Name extends string, Cols extends readonly string[]> = Readonly<{
  set(changes: Assignments<Cols>): UpdateBuilder<Name, Cols>;
  where(col: Cols[number], op: Operator, value?: unknown): UpdateBuilder<Name, Cols>;
  returning(...columns: readonly Cols[number][]): UpdateBuilder<Name, Cols>;
  toSQL(): Sql;
  execute(executor: Executor): Promise<{ rows: unknown[] }>;
}>;

export type DeleteBuilder<Name extends string, Cols extends readonly string[]> = Readonly<{
  where(col: Cols[number], op: Operator, value?: unknown): DeleteBuilder<Name, Cols>;
  returning(...columns: readonly Cols[number][]): DeleteBuilder<Name, Cols>;
  toSQL(): Sql;
  execute(executor: Executor): Promise<{ rows: unknown[] }>;
}>;

type Entry = readonly [column: string, value: unknown];

// Vérifie chaque clé contre les colonnes déclarées ; une valeur `undefined` est ignorée.
function entriesOf(t: TableDef<string, readonly string[]>, row: Readonly<Record<string, unknown>>): Entry[] {
  const entries: Entry[] = [];
  for (const column of Object.keys(row)) {
    if (!t.columns.includes(column)) throw new QueryError(`Colonne inconnue « ${column} » sur ${t.name}`);
    const value = row[column];
    if (value !== undefined) entries.push([column, value]);
  }
  return entries;
}

function checkReturning(t: TableDef<string, readonly string[]>, columns: readonly string[]): readonly string[] {
  if (columns.length === 0) throw new QueryError("returning attend au moins une colonne");
  for (const column of columns) {
    if (!t.columns.includes(column)) throw new QueryError(`Colonne inconnue « ${column} » sur ${t.name}`);
  }
  return Object.freeze([...columns]);
}

const returningSQL = (columns: readonly string[]): string =>
  columns.length === 0 ? "" : ` RETURNING ${columns.map(quoteIdentifier).join(", ")}`;

function condition<Name extends string, Cols extends readonly string[]>(
  t: TableDef<Name, Cols>,
  col: Cols[number],
  op: Operator,
  value: unknown
): Condition {
  const ref = qualify(t, col);
  assertOperator(op);
  return { ref, op, value: snapshotValue(value) };
}

function whereSQL(conditions: readonly Condition[], values: unknown[]): string {
  return ` WHERE ${compileConditions(conditions, values).join(" AND ")}`;
}

export function insertInto<Name extends string, Cols extends readonly string[]>(
  t: TableDef<Name, Cols>
): InsertBuilder<Name, Cols> {
  type State = Readonly<{ entries: readonly Entry[] | undefined; returning: readonly string[] }>;

  const make = (state: State): InsertBuilder<Name, Cols> => {
    const toSQL = (): Sql => {
      if (state.entries === undefined) throw new QueryError("INSERT sans values refusé");
      if (state.entries.length === 0) throw new QueryError("INSERT sans valeur refusé");
      const columns = state.entries.map(([column]) => quoteIdentifier(column)).join(", ");
      const values = state.entries.map(([, value]) => value);
      const placeholders = values.map((_, index) => `$${index + 1}`).join(", ");
      return {
        text: `INSERT INTO ${quoteIdentifier(t.name)} (${columns}) VALUES (${placeholders})${returningSQL(state.returning)}`,
        values,
      };
    };

    return Object.freeze({
      values(row) {
        const entries = entriesOf(t, row);
        if (entries.some(([, value]) => value instanceof Increment)) {
          throw new QueryError("Une expression n'est pas autorisée dans INSERT");
        }
        return make({ ...state, entries });
      },
      returning(...columns) {
        return make({ ...state, returning: checkReturning(t, columns) });
      },
      toSQL,
      async execute(executor) {
        const { text, values } = toSQL();
        return executor.query(text, values);
      },
    });
  };

  return make({ entries: undefined, returning: [] });
}

export function update<Name extends string, Cols extends readonly string[]>(
  t: TableDef<Name, Cols>
): UpdateBuilder<Name, Cols> {
  type State = Readonly<{
    entries: readonly Entry[];
    conditions: readonly Condition[];
    returning: readonly string[];
  }>;

  const make = (state: State): UpdateBuilder<Name, Cols> => {
    const toSQL = (): Sql => {
      if (state.entries.length === 0) throw new QueryError("UPDATE sans set refusé");
      // Garde-fou : jamais de mise à jour de toute la table par accident.
      if (state.conditions.length === 0) throw new QueryError("UPDATE sans WHERE refusé");
      const values: unknown[] = [];
      const assignments = state.entries.map(([column, value]) => {
        const target = quoteIdentifier(column);
        if (value instanceof Increment) {
          values.push(value.amount);
          return `${target} = ${quoteIdentifier(value.column)} + $${values.length}`;
        }
        values.push(value);
        return `${target} = $${values.length}`;
      });
      const text =
        `UPDATE ${quoteIdentifier(t.name)} SET ${assignments.join(", ")}` +
        whereSQL(state.conditions, values) +
        returningSQL(state.returning);
      return { text, values };
    };

    return Object.freeze({
      set(changes) {
        const entries = entriesOf(t, changes);
        for (const [, value] of entries) {
          if (value instanceof Increment && !t.columns.includes(value.column)) {
            throw new QueryError(`Colonne inconnue « ${value.column} » sur ${t.name}`);
          }
        }
        return make({ ...state, entries: [...state.entries, ...entries] });
      },
      where(col, op, value) {
        return make({ ...state, conditions: [...state.conditions, condition(t, col, op, value)] });
      },
      returning(...columns) {
        return make({ ...state, returning: checkReturning(t, columns) });
      },
      toSQL,
      async execute(executor) {
        const { text, values } = toSQL();
        return executor.query(text, values);
      },
    });
  };

  return make({ entries: [], conditions: [], returning: [] });
}

export function deleteFrom<Name extends string, Cols extends readonly string[]>(
  t: TableDef<Name, Cols>
): DeleteBuilder<Name, Cols> {
  type State = Readonly<{ conditions: readonly Condition[]; returning: readonly string[] }>;

  const make = (state: State): DeleteBuilder<Name, Cols> => {
    const toSQL = (): Sql => {
      // Garde-fou : jamais de suppression de toute la table par accident.
      if (state.conditions.length === 0) throw new QueryError("DELETE sans WHERE refusé");
      const values: unknown[] = [];
      const text =
        `DELETE FROM ${quoteIdentifier(t.name)}` +
        whereSQL(state.conditions, values) +
        returningSQL(state.returning);
      return { text, values };
    };

    return Object.freeze({
      where(col, op, value) {
        return make({ ...state, conditions: [...state.conditions, condition(t, col, op, value)] });
      },
      returning(...columns) {
        return make({ ...state, returning: checkReturning(t, columns) });
      },
      toSQL,
      async execute(executor) {
        const { text, values } = toSQL();
        return executor.query(text, values);
      },
    });
  };

  return make({ conditions: [], returning: [] });
}