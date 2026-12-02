import { QueryError, qualify, assertOperator, type TableDef, type Operator } from "./table.js";

export type SelectBuilder<
  Name extends string,
  Cols extends readonly string[],
  Selected extends readonly Cols[number][]
> = {
  where(col: Cols[number], op: Operator, value?: unknown): SelectBuilder<Name, Cols, Selected>;
  orderBy(col: Cols[number], dir?: "asc" | "desc"): SelectBuilder<Name, Cols, Selected>;
  limit(n: number): SelectBuilder<Name, Cols, Selected>;
  offset(n: number): SelectBuilder<Name, Cols, Selected>;
  toSQL(): { text: string; values: readonly unknown[] };
};

type Condition = { col: string; op: Operator; value: unknown };

export function select<
  Name extends string,
  Cols extends readonly string[],
  Selected extends readonly Cols[number][]
>(
  t: TableDef<Name, Cols>,
  columns: Selected
): SelectBuilder<Name, Cols, Selected> {
  for (const c of columns) {
    if (!t.columns.includes(c)) {
      throw new QueryError(`Colonne inconnue « ${c} » sur ${t.name}`);
    }
  }

  const conds: Condition[] = [];
  const orders: { col: string; dir: "asc" | "desc" }[] = [];
  let lim: number | undefined;
  let off: number | undefined;

  const builder: SelectBuilder<Name, Cols, Selected> = {
    where(col, op, value) {
      if (!t.columns.includes(col)) throw new QueryError(`Colonne inconnue « ${col} » sur ${t.name}`);
      assertOperator(op);
      conds.push({ col, op, value });
      return builder;
    },
    orderBy(col, dir = "asc") {
      if (!t.columns.includes(col)) throw new QueryError(`Colonne inconnue « ${col} »`);
      orders.push({ col, dir });
      return builder;
    },
    limit(n) {
      if (!Number.isSafeInteger(n) || n < 0) throw new QueryError("limit invalide");
      lim = n;
      return builder;
    },
    offset(n) {
      if (!Number.isSafeInteger(n) || n < 0) throw new QueryError("offset invalide");
      off = n;
      return builder;
    },
    toSQL() {
      const values: unknown[] = [];
      
      const selectList = columns
        .map((c) => `"${c}"`)
        .join(", ");

      const whereParts: string[] = [];
      for (const c of conds) {
        const col = qualify(t, c.col as Cols[number]);
        if (c.op === "is null" || c.op === "is not null") {
          whereParts.push(`${col} ${c.op.toUpperCase()}`);
        } else if (c.op === "in") {
          if (!Array.isArray(c.value) || c.value.length === 0) {
            throw new QueryError("IN attend un tableau non vide");
          }
          const placeholders = c.value.map((v) => {
            values.push(v);
            return `$${values.length}`;
          });
          whereParts.push(`${col} IN (${placeholders.join(", ")})`);
        } else if (c.op === "matches") {
          values.push(c.value);
          whereParts.push(`${col} @@ plainto_tsquery('french', $${values.length})`);
        } else {
          values.push(c.value);
          whereParts.push(`${col} ${c.op.toUpperCase()} $${values.length}`);
        }
      }

      const orderParts = orders.map((o) => {
        const col = qualify(t, o.col as Cols[number]);
        return `${col} ${o.dir.toUpperCase()}`;
      });

      let text = `SELECT ${selectList} FROM "${t.name}"`;
      if (whereParts.length) text += ` WHERE ${whereParts.join(" AND ")}`;
      if (orderParts.length) text += ` ORDER BY ${orderParts.join(", ")}`;
      if (lim !== undefined) {
        values.push(lim);
        text += ` LIMIT $${values.length}`;
      }
      if (off !== undefined) {
        values.push(off);
        text += ` OFFSET $${values.length}`;
      }

      return { text, values };
    },
  };

  return builder;
}