export class QueryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QueryError";
  }
}

export type TableDef<Name extends string, Cols extends readonly string[]> = Readonly<{
  name: Name;
  columns: Cols;
}>;

export function table<Name extends string, Cols extends readonly string[]>(
  name: Name,
  columns: Cols
): TableDef<Name, Cols> {
  return Object.freeze({ name, columns });
}

export function qualify<Name extends string, Cols extends readonly string[]>(
  t: TableDef<Name, Cols>,
  column: Cols[number]
): string {
  if (!t.columns.includes(column)) {
    throw new QueryError(`Colonne inconnue « ${column} » sur ${t.name}`);
  }
  return `"${t.name}"."${column}"`;
}

// Liste fermée des opérateurs autorisés
export type Operator =
  | "="
  | "<>"
  | "<"
  | "<="
  | ">"
  | ">="
  | "ilike"
  | "in"
  | "is null"
  | "is not null"
  | "matches";

export const OPERATORS: readonly Operator[] = [
  "=", "<>", "<", "<=", ">", ">=", "ilike", "in", "is null", "is not null", "matches",
];

export function assertOperator(op: string): asserts op is Operator {
  if (!OPERATORS.includes(op as Operator)) {
    throw new QueryError(`Opérateur non autorisé « ${op} »`);
  }
}