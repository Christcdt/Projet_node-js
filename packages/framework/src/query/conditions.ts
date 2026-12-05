import { QueryError } from "./table.ts";
import type { Operator } from "./table.ts";

export type Condition = Readonly<{ ref: string; op: Operator; value: unknown }>;

export const snapshotValue = (value: unknown): unknown =>
  Array.isArray(value) ? Object.freeze([...value]) : value;

export function compileConditions(conditions: readonly Condition[], values: unknown[]): string[] {
  const parts: string[] = [];
  for (const condition of conditions) {
    if (condition.op === "is null" || condition.op === "is not null") {
      parts.push(`${condition.ref} ${condition.op.toUpperCase()}`);
    } else if (condition.op === "in") {
      if (!Array.isArray(condition.value) || condition.value.length === 0) {
        throw new QueryError("IN attend un tableau non vide");
      }
      const placeholders = condition.value.map((value: unknown) => {
        values.push(value);
        return `$${values.length}`;
      });
      parts.push(`${condition.ref} IN (${placeholders.join(", ")})`);
    } else if (condition.op === "matches") {
      values.push(condition.value);
      parts.push(`${condition.ref} @@ plainto_tsquery('french', $${values.length})`);
    } else {
      values.push(condition.value);
      parts.push(`${condition.ref} ${condition.op.toUpperCase()} $${values.length}`);
    }
  }
  return parts;
}