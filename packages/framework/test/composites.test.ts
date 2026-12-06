import { describe, expect, it } from "vitest";
import { array, nullable, object, oneOf, optional, withDefault } from "../../framework/src/validation/composites.ts";
import { string } from "../../framework/src/validation/scalars.ts";
import type { Infer, Result } from "../../framework/src/validation/core.ts";

const JourneyCreate = object({
  title: string({ min: 3, max: 120 }),
  summary: optional(string({ max: 2000 })),
  visibility: withDefault(oneOf(["public", "private"]), "private"),
  tags: withDefault(array(string({ min: 1, max: 30 }), { max: 10 }), []),
});
type JourneyCreate = Infer<typeof JourneyCreate>;

const problems = <T>(result: Result<T>): string[] => {
  if (result.ok) throw new Error("un échec était attendu");
  return result.issues.map((i) => `${i.path}:${i.code}`);
};

describe("object", () => {
  it("applique les défauts et ne garde que les clés déclarées", () => {
    const journey: JourneyCreate = JourneyCreate.parse({ title: "Lisbonne", authorId: 7, role: "admin" });
    expect(journey).toEqual({ title: "Lisbonne", visibility: "private", tags: [] });
    expect(Object.keys(journey)).toEqual(["title", "visibility", "tags"]);
  });

  it("garde les valeurs fournies", () => {
    const input = { title: "Porto", summary: "Une semaine", visibility: "public", tags: ["mer"] };
    expect(JourneyCreate.parse(input)).toEqual(input);
  });

  it("refuse ce qui n'est pas un objet", () => {
    for (const input of [null, [], "x", 12, undefined]) {
      expect(problems(JourneyCreate.safeParse(input))).toEqual([":type"]);
    }
  });

  it("collecte toutes les erreurs, avec des chemins précis", () => {
    const result = JourneyCreate.safeParse({ title: "a", tags: ["", "ok", "x".repeat(31)], visibility: "secret" });
    expect(problems(result)).toEqual(["title:min", "visibility:oneOf", "tags[0]:min", "tags[2]:max"]);
  });

  it("chemin imbriqué du type steps[2].title", () => {
    const Steps = object({ steps: array(object({ title: string({ min: 1 }) })) });
    const result = Steps.safeParse({ steps: [{ title: "a" }, { title: "b" }, { title: "" }] });
    expect(problems(result)).toEqual(["steps[2].title:min"]);
    expect(problems(Steps.safeParse({ steps: [1] }))).toEqual(["steps[0]:type"]);
  });

  it("ne lit que les propriétés propres (hasOwn)", () => {
    expect(problems(object({ toString: string() }).safeParse({}))).toEqual(["toString:type"]);
    const pirate = JSON.parse('{"__proto__": {"title": "pirate"}}');
    expect(problems(object({ title: string() }).safeParse(pirate))).toEqual(["title:type"]);
  });
});

describe("optional et withDefault", () => {
  it("optional : absent accepté, présent validé", () => {
    const s = optional(string({ max: 3 }));
    expect(s.safeParse(undefined)).toEqual({ ok: true, value: undefined });
    expect(s.safeParse("abc")).toEqual({ ok: true, value: "abc" });
    expect(problems(s.safeParse("abcd"))).toEqual([":max"]);
  });

  it("withDefault : défaut si absent, valeur validée sinon", () => {
    const s = withDefault(string({ min: 2 }), "xx");
    expect(s.parse(undefined)).toBe("xx");
    expect(s.parse("abc")).toBe("abc");
    expect(problems(s.safeParse("a"))).toEqual([":min"]);
  });

  it("withDefault : le défaut n'est jamais partagé entre deux appels", () => {
    const s = withDefault(array(string()), []);
    const a = s.parse(undefined);
    a.push("x");
    expect(s.parse(undefined)).toEqual([]);
  });
});

describe("array", () => {
  it("refuse ce qui n'est pas une liste", () => {
    expect(problems(array(string()).safeParse("abc"))).toEqual([":type"]);
  });

  it("min et max, aux limites", () => {
    const s = array(string(), { min: 1, max: 2 });
    expect(s.parse(["a"])).toEqual(["a"]);
    expect(s.parse(["a", "b"])).toEqual(["a", "b"]);
    expect(problems(s.safeParse([]))).toEqual([":min"]);
    expect(problems(s.safeParse(["a", "b", "c"]))).toEqual([":max"]);
  });

  it("valide chaque élément et nomme son indice", () => {
    expect(problems(array(string()).safeParse(["a", 1, "b", 2]))).toEqual(["[1]:type", "[3]:type"]);
  });
});

describe("oneOf", () => {
  it("accepte une valeur de la liste, refuse le reste", () => {
    const s = oneOf(["public", "private"]);
    expect(s.parse("public")).toBe("public");
    expect(problems(s.safeParse("secret"))).toEqual([":oneOf"]);
    expect(problems(s.safeParse(12))).toEqual([":oneOf"]);
  });
});
describe("nullable", () => {
  it("accepte null et la valeur interne, refuse le reste", () => {
    const s = nullable(string());
    expect(s.parse(null)).toBeNull();
    expect(s.parse("a")).toBe("a");
    expect(problems(s.safeParse(12))).toEqual([":type"]);
    expect(problems(s.safeParse(undefined))).toEqual([":type"]);
  });
});
