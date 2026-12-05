import type { Executor } from "./connection.ts";
import { compileConditions, snapshotValue } from "./conditions.ts";
import type { Condition } from "./conditions.ts";
import {
  QueryError,
  assertOperator,
  quoteIdentifier,
  type TableDef,
  type Operator,
} from "./table.ts";

// Une colonne : « colonne » (table de départ) ou « table.colonne » (table de départ ou jointe).
type Ref<Name extends string, Cols extends readonly string[], Joined extends string> =
  | Cols[number]
  | `${Name}.${Cols[number]}`
  | Joined;

export type SelectBuilder<
  Name extends string,
  Cols extends readonly string[],
  Selected extends readonly Cols[number][],
  Joined extends string = never,
  Aliases extends string = never
> = Readonly<{
  innerJoin<JName extends string, JCols extends readonly string[]>(
    joined: TableDef<JName, JCols>,
    left: Ref<Name, Cols, Joined>,
    right: `${JName}.${JCols[number]}`
  ): SelectBuilder<Name, Cols, Selected, Joined | `${JName}.${JCols[number]}`, Aliases>;
  leftJoin<JName extends string, JCols extends readonly string[]>(
    joined: TableDef<JName, JCols>,
    left: Ref<Name, Cols, Joined>,
    right: `${JName}.${JCols[number]}`
  ): SelectBuilder<Name, Cols, Selected, Joined | `${JName}.${JCols[number]}`, Aliases>;
  select(...columns: readonly Ref<Name, Cols, Joined>[]): SelectBuilder<Name, Cols, Selected, Joined, Aliases>;
  selectAs<A extends string>(
    column: Ref<Name, Cols, Joined>,
    alias: A
  ): SelectBuilder<Name, Cols, Selected, Joined, Aliases | A>;
  count<A extends string>(
    column: Ref<Name, Cols, Joined> | "*",
    alias: A
  ): SelectBuilder<Name, Cols, Selected, Joined, Aliases | A>;
  countDistinct<A extends string>(
    column: Ref<Name, Cols, Joined>,
    alias: A
  ): SelectBuilder<Name, Cols, Selected, Joined, Aliases | A>;
  max<A extends string>(
    column: Ref<Name, Cols, Joined>,
    alias: A
  ): SelectBuilder<Name, Cols, Selected, Joined, Aliases | A>;
  arrayAgg<A extends string>(
    column: Ref<Name, Cols, Joined>,
    alias: A
  ): SelectBuilder<Name, Cols, Selected, Joined, Aliases | A>;
  where(col: Ref<Name, Cols, Joined>, op: Operator, value?: unknown): SelectBuilder<Name, Cols, Selected, Joined, Aliases>;
  orWhere(col: Ref<Name, Cols, Joined>, op: Operator, value?: unknown): SelectBuilder<Name, Cols, Selected, Joined, Aliases>;
  groupBy(...columns: readonly Ref<Name, Cols, Joined>[]): SelectBuilder<Name, Cols, Selected, Joined, Aliases>;
  orderBy(
    col: Ref<Name, Cols, Joined> | Aliases,
    dir?: "asc" | "desc"
  ): SelectBuilder<Name, Cols, Selected, Joined, Aliases>;
  limit(n: number): SelectBuilder<Name, Cols, Selected, Joined, Aliases>;
  offset(n: number): SelectBuilder<Name, Cols, Selected, Joined, Aliases>;
  withTotal(): SelectBuilder<Name, Cols, Selected, Joined, Aliases | "total">;
  toSQL(): { text: string; values: readonly unknown[] };
  execute(executor: Executor): Promise<{ rows: unknown[] }>;
}>;

type Table = TableDef<string, readonly string[]>;
type ColumnRef = Readonly<{ table: string; column: string }>;
type Choice = Readonly<{ ref: ColumnRef; alias: string | undefined; bare: boolean }>;
type Join = Readonly<{ kind: "INNER" | "LEFT"; table: string; left: ColumnRef; right: ColumnRef }>;
type Aggregate = Readonly<{ sql: string; alias: string }>;
type Ordering = Readonly<{ sql: string; dir: "asc" | "desc" }>;
type AggregateFn = "COUNT" | "COUNT DISTINCT" | "MAX" | "ARRAY_AGG";
type BuilderState = Readonly<{
  tables: readonly Table[];
  choices: readonly Choice[];
  joins: readonly Join[];
  aggregates: readonly Aggregate[];
  conditions: readonly Condition[];
  groups: readonly string[];
  orders: readonly Ordering[];
  total: boolean;
  limit: number | undefined;
  offset: number | undefined;
}>;

const ALIAS = /^[A-Za-z_][A-Za-z0-9_]*$/;

const sqlOf = (ref: ColumnRef): string =>
  `${quoteIdentifier(ref.table)}.${quoteIdentifier(ref.column)}`;

const aliasesOf = (state: BuilderState): readonly string[] => [
  ...state.choices.flatMap((choice) => (choice.alias === undefined ? [] : [choice.alias])),
  ...state.aggregates.map((aggregate) => aggregate.alias),
  ...(state.total ? ["total"] : []),
];

const assertAlias = (state: BuilderState, alias: string): void => {
  if (!ALIAS.test(alias)) throw new QueryError(`Alias invalide « ${alias} »`);
  if (aliasesOf(state).includes(alias)) throw new QueryError(`Alias déjà utilisé « ${alias} »`);
};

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

  // Vérifie une colonne « colonne » ou « table.colonne » contre la table qui la porte.
  const resolve = (tables: readonly Table[], ref: string): ColumnRef => {
    const dot = ref.indexOf(".");
    if (dot === -1) {
      if (!t.columns.includes(ref)) throw new QueryError(`Colonne inconnue « ${ref} » sur ${t.name}`);
      return { table: t.name, column: ref };
    }
    const tableName = ref.slice(0, dot);
    const column = ref.slice(dot + 1);
    const owner = tables.find((candidate) => candidate.name === tableName);
    if (!owner) throw new QueryError(`Table inconnue « ${tableName} » dans la requête`);
    if (!owner.columns.includes(column)) throw new QueryError(`Colonne inconnue « ${column} » sur ${owner.name}`);
    return { table: owner.name, column };
  };

  const addJoin = (
    state: BuilderState,
    kind: Join["kind"],
    joined: Table,
    left: string,
    right: string
  ): BuilderState => {
    if (state.tables.some((candidate) => candidate.name === joined.name)) {
      throw new QueryError(`Table déjà présente dans la requête « ${joined.name} »`);
    }
    const leftRef = resolve(state.tables, left);
    const rightRef = resolve([...state.tables, joined], right);
    if (rightRef.table !== joined.name) {
      throw new QueryError(`La colonne de droite doit appartenir à ${joined.name}`);
    }
    return {
      ...state,
      tables: [...state.tables, joined],
      joins: [...state.joins, { kind, table: joined.name, left: leftRef, right: rightRef }],
    };
  };

  const addAggregate = (
    state: BuilderState,
    fn: AggregateFn,
    column: string,
    alias: string
  ): BuilderState => {
    let sql: string;
    if (column === "*") {
      if (fn !== "COUNT") throw new QueryError("« * » n'est autorisé que pour count");
      sql = "COUNT(*)";
    } else {
      const ref = sqlOf(resolve(state.tables, column));
      sql = fn === "COUNT DISTINCT" ? `COUNT(DISTINCT ${ref})` : `${fn}(${ref})`;
    }
    assertAlias(state, alias);
    return { ...state, aggregates: [...state.aggregates, { sql, alias }] };
  };

  const makeBuilder = <J extends string, A extends string>(
    state: BuilderState
  ): SelectBuilder<Name, Cols, Selected, J, A> => {
    const toSQL = (): { text: string; values: readonly unknown[] } => {
      const values: unknown[] = [];
      const joined = state.joins.length > 0;
      const items = [
        ...state.choices.map((choice) => {
          const column =
            choice.bare && !joined ? quoteIdentifier(choice.ref.column) : sqlOf(choice.ref);
          return choice.alias === undefined ? column : `${column} AS ${quoteIdentifier(choice.alias)}`;
        }),
        ...state.aggregates.map((aggregate) => `${aggregate.sql} AS ${quoteIdentifier(aggregate.alias)}`),
        ...(state.total ? ['COUNT(*) OVER() AS "total"'] : []),
      ];
      if (items.length === 0) throw new QueryError("SELECT sans colonne");
      if (state.aggregates.length > 0 && state.choices.length > 0 && state.groups.length === 0) {
        throw new QueryError("Colonnes et agrégats sans GROUP BY refusés");
      }

      const whereParts = compileConditions(state.conditions, values);
      const orderParts = state.orders.map((order) => `${order.sql} ${order.dir.toUpperCase()}`);

      let text = `SELECT ${items.join(", ")} FROM ${quoteIdentifier(t.name)}`;
      for (const join of state.joins) {
        text += ` ${join.kind} JOIN ${quoteIdentifier(join.table)} ON ${sqlOf(join.left)} = ${sqlOf(join.right)}`;
      }
      if (whereParts.length > 0) text += ` WHERE ${whereParts.join(" AND ")}`;
      if (state.groups.length > 0) text += ` GROUP BY ${state.groups.join(", ")}`;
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
      innerJoin<JName extends string, JCols extends readonly string[]>(
        joined: TableDef<JName, JCols>,
        left: string,
        right: `${JName}.${JCols[number]}`
      ) {
        return makeBuilder<J | `${JName}.${JCols[number]}`, A>(addJoin(state, "INNER", joined, left, right));
      },
      leftJoin<JName extends string, JCols extends readonly string[]>(
        joined: TableDef<JName, JCols>,
        left: string,
        right: `${JName}.${JCols[number]}`
      ) {
        return makeBuilder<J | `${JName}.${JCols[number]}`, A>(addJoin(state, "LEFT", joined, left, right));
      },
      select(...refs) {
        const added = refs.map((ref): Choice => ({
          ref: resolve(state.tables, ref),
          alias: undefined,
          bare: !ref.includes("."),
        }));
        return makeBuilder<J, A>({ ...state, choices: [...state.choices, ...added] });
      },
      selectAs<AA extends string>(column: string, alias: AA) {
        const ref = resolve(state.tables, column);
        assertAlias(state, alias);
        const choice: Choice = { ref, alias, bare: !column.includes(".") };
        return makeBuilder<J, A | AA>({ ...state, choices: [...state.choices, choice] });
      },
      count<AA extends string>(column: string, alias: AA) {
        return makeBuilder<J, A | AA>(addAggregate(state, "COUNT", column, alias));
      },
      countDistinct<AA extends string>(column: string, alias: AA) {
        return makeBuilder<J, A | AA>(addAggregate(state, "COUNT DISTINCT", column, alias));
      },
      max<AA extends string>(column: string, alias: AA) {
        return makeBuilder<J, A | AA>(addAggregate(state, "MAX", column, alias));
      },
      arrayAgg<AA extends string>(column: string, alias: AA) {
        return makeBuilder<J, A | AA>(addAggregate(state, "ARRAY_AGG", column, alias));
      },
      where(col, op, value) {
        const ref = sqlOf(resolve(state.tables, col));
        assertOperator(op);
        return makeBuilder<J, A>({
          ...state,
          conditions: [...state.conditions, { ref, op, value: snapshotValue(value) }],
        });
      },
      orWhere(col, op, value) {
        const ref = sqlOf(resolve(state.tables, col));
        assertOperator(op);
        return makeBuilder<J, A>({
          ...state,
          conditions: [
            ...state.conditions,
            { ref, op, value: snapshotValue(value), or: true },
          ],
        });
      },
      groupBy(...refs) {
        const added = refs.map((ref) => sqlOf(resolve(state.tables, ref)));
        return makeBuilder<J, A>({ ...state, groups: [...state.groups, ...added] });
      },
      orderBy(col, dir = "asc") {
        const sql = aliasesOf(state).includes(col)
          ? quoteIdentifier(col)
          : sqlOf(resolve(state.tables, col));
        if (dir !== "asc" && dir !== "desc") {
          throw new QueryError("Direction de tri non autorisée");
        }
        return makeBuilder<J, A>({ ...state, orders: [...state.orders, { sql, dir }] });
      },
      limit(n) {
        if (!Number.isSafeInteger(n) || n < 0) throw new QueryError("limit invalide");
        return makeBuilder<J, A>({ ...state, limit: n });
      },
      offset(n) {
        if (!Number.isSafeInteger(n) || n < 0) throw new QueryError("offset invalide");
        return makeBuilder<J, A>({ ...state, offset: n });
      },
      withTotal() {
        assertAlias(state, "total");
        return makeBuilder<J, A | "total">({ ...state, total: true });
      },
      toSQL,
      async execute(executor) {
        const { text, values } = toSQL();
        return executor.query(text, values);
      },
    });
  };

  const choices = columns.map((column): Choice => ({
    ref: { table: t.name, column },
    alias: undefined,
    bare: true,
  }));

  return makeBuilder<never, never>({
    tables: [t],
    choices: Object.freeze(choices),
    joins: [],
    aggregates: [],
    conditions: [],
    groups: [],
    orders: [],
    total: false,
    limit: undefined,
    offset: undefined,
  });
}