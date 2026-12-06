import { describe, expect, it } from "vitest";
import { select } from "../../src/query/select.ts";
import { table } from "../../src/query/table.ts";
import { compileConditions } from "../../src/query/conditions.ts";

const journeys = table("journeys", ["id", "author_id", "title", "visibility"]);

describe("orWhere", () => {
  it("groupe la condition avec la précédente entre parenthèses", () => {
    const { text, values } = select(journeys, ["id"])
      .where("visibility", "=", "public")
      .orWhere("author_id", "=", 7)
      .toSQL();
    expect(text).toBe(
      'SELECT "id" FROM "journeys" WHERE ("journeys"."visibility" = $1 OR "journeys"."author_id" = $2)',
    );
    expect(values).toEqual(["public", 7]);
  });

  it("enchaîne plusieurs orWhere sur le même groupe", () => {
    const { text } = select(journeys, ["id"])
      .where("visibility", "=", "public")
      .orWhere("author_id", "=", 7)
      .orWhere("author_id", "=", 8)
      .toSQL();
    expect(text).toContain(
      '(("journeys"."visibility" = $1 OR "journeys"."author_id" = $2) OR "journeys"."author_id" = $3)',
    );
  });

  it("garde les where suivants en AND après le groupe OR", () => {
    const { text } = select(journeys, ["id"])
      .where("title", "ilike", "%a%")
      .orWhere("title", "ilike", "%b%")
      .where("visibility", "=", "public")
      .toSQL();
    expect(text).toContain(
      '("journeys"."title" ILIKE $1 OR "journeys"."title" ILIKE $2) AND "journeys"."visibility" = $3',
    );
  });

  it("refuse un orWhere sans condition précédente", () => {
    expect(() =>
      compileConditions(
        [{ ref: '"x"', op: "=", value: 1, or: true }],
        [],
      ),
    ).toThrow("orWhere sans condition précédente");
  });
});
