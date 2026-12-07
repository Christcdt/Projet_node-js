import { QueryError } from "./table.ts";
import type { Operator } from "./table.ts";

export type Condition = Readonly<{
  ref: string;
  op: Operator;
  value: unknown;
  or?: boolean;
}>;

export const snapshotValue = (value: unknown): unknown =>
  Array.isArray(value) ? Object.freeze([...value]) : value;

export function compileConditions(conditions: readonly Condition[], values: unknown[]): string[] {
  const parts: string[] = [];
  const render = (condition: Condition): string => {
    if (condition.op === "is null" || condition.op === "is not null") {
      return `${condition.ref} ${condition.op.toUpperCase()}`;
    } else if (condition.op === "in") {
      if (!Array.isArray(condition.value) || condition.value.length === 0) {
        throw new QueryError("IN attend un tableau non vide");
      }
      const placeholders = condition.value.map((value: unknown) => {
        values.push(value);
        return `$${values.length}`;
      });
      return `${condition.ref} IN (${placeholders.join(", ")})`;
    } else if (condition.op === "matches") {
      values.push(condition.value);
      return `${condition.ref} @@ plainto_tsquery('french', $${values.length})`;
    } else {
      values.push(condition.value);
      return `${condition.ref} ${condition.op.toUpperCase()} $${values.length}`;
    }
  };
  for (const condition of conditions) {
    const piece = render(condition);
    if (condition.or) {
      const previous = parts.pop();
      if (previous === undefined) {
        throw new QueryError("orWhere sans condition précédente");
      }
      parts.push(`(${previous} OR ${piece})`);
    } else {
      parts.push(piece);
    }
  }
  return parts;
}
