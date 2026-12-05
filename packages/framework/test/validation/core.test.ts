import { describe, it, expect } from "vitest";
import * as v from "../../src/validation/index.ts";

describe("Validation - core et refine", () => {
  it("parse lance une erreur si la validation échoue", () => {
    const schema = v.string({ min: 5 });
    expect(() => schema.parse("abc")).toThrow();
  });

  it("refine rejette la valeur si la condition est fausse", () => {
    const schema = v.string({ min: 2 }).refine(
      (val) => val === "ok",
      "doit être ok"
    );
    
    const result = schema.safeParse("pas-ok");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues).toEqual([
        { path: "", code: "refine", message: "doit être ok" }
      ]);
    }
  });

  it("refine accepte la valeur si la condition est vraie", () => {
    const schema = v.string({ min: 2 }).refine(
      (val) => val === "ok",
      "doit être ok"
    );
    
    const result = schema.safeParse("ok");
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toBe("ok");
    }
  });

  it("refine propage les erreurs du schéma parent", () => {
    const schema = v.string({ min: 5 }).refine(
      (val) => val === "ok",
      "doit être ok"
    );
    
    const result = schema.safeParse("abc");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues).toEqual([
        { path: "", code: "min", message: "au moins 5 caractères" }
      ]);
    }
  });
});