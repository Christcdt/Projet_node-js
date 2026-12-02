import { describe, expect, test } from "vitest";
import { table, qualify, assertOperator, QueryError } from "../../src/query/table.js";

describe("QB-02 : table.ts", () => {
  const myTable = table("users", ["id", "name"] as const);

  test("déclare une table correctement", () => {
    expect(myTable.name).toBe("users");
    expect(myTable.columns).toEqual(["id", "name"]);
  });

  test("qualify() renvoie la colonne formatée", () => {
    expect(qualify(myTable, "id")).toBe(`"users"."id"`);
  });

  test("qualify() rejette une colonne inconnue", () => {
    expect(() => qualify(myTable, "nope" as never)).toThrowError(QueryError);
  });

  test("assertOperator() accepte un opérateur valide", () => {
    expect(() => assertOperator("=")).not.toThrow();
    expect(() => assertOperator("matches")).not.toThrow();
  });

  test("assertOperator() rejette un opérateur invalide", () => {
    expect(() => assertOperator("DROP")).toThrowError(QueryError);
  });
});