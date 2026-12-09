import { fail, schema, type Infer, type Issue, type Schema } from "./core.ts";

const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x);

type Shape = Record<string, Schema<unknown>>;
type OptionalKeys<S extends Shape> = {
  [K in keyof S]-?: undefined extends Infer<S[K]> ? K : never;
}[keyof S];
type Output<S extends Shape> =
  { [K in Exclude<keyof S, OptionalKeys<S>>]: Infer<S[K]> } &
  { [K in OptionalKeys<S>]?: Exclude<Infer<S[K]>, undefined> };

export const object = <S extends Shape>(shape: S): Schema<Output<S>> =>
  schema<Output<S>>((input, path) => {
    if (!isRecord(input)) return fail(path, "type", "doit être un objet");
    const out: Record<string, unknown> = {};
    const issues: Issue[] = [];
    for (const [key, field] of Object.entries(shape)) {
      const value = Object.hasOwn(input, key) ? input[key] : undefined;
      const r = field.run(value, path ? `${path}.${key}` : key);
      if (!r.ok) issues.push(...r.issues);
      else if (r.value !== undefined) out[key] = r.value; 
    }
    return issues.length > 0 ? { ok: false, issues } : { ok: true, value: out as Output<S> };
  });

export const nullable = <T>(inner: Schema<T>): Schema<T | null> =>
  schema<T | null>((input, path) =>
    input === null ? { ok: true, value: null } : inner.run(input, path),
  );

export const optional = <T>(inner: Schema<T>): Schema<T | undefined> =>
  schema<T | undefined>((input, path) =>
    input === undefined ? { ok: true, value: undefined } : inner.run(input, path),
  );

export const withDefault = <T>(inner: Schema<T>, fallback: T): Schema<T> =>
  schema<T>((input, path) =>
    input === undefined ? { ok: true, value: structuredClone(fallback) } : inner.run(input, path),
  );

export const array = <T>(item: Schema<T>, rules: { min?: number; max?: number } = {}): Schema<T[]> =>
  schema<T[]>((input, path) => {
    if (!Array.isArray(input)) return fail(path, "type", "doit être une liste");
    const items: readonly unknown[] = input;
    const out: T[] = [];
    const issues: Issue[] = [];
    if (rules.min !== undefined && items.length < rules.min) {
      issues.push({ path, code: "min", message: `au moins ${rules.min} éléments` });
    }
    if (rules.max !== undefined && items.length > rules.max) {
      issues.push({ path, code: "max", message: `au plus ${rules.max} éléments` });
    }
    items.forEach((element, i) => {
      const r = item.run(element, `${path}[${i}]`);
      if (!r.ok) issues.push(...r.issues);
      else out.push(r.value);
    });
    return issues.length > 0 ? { ok: false, issues } : { ok: true, value: out };
  });

export const oneOf = <const V extends string>(values: readonly V[]): Schema<V> =>
  schema<V>((input, path) => {
    const found = values.find((v) => v === input);
    return found === undefined
      ? fail(path, "oneOf", `doit être l'une des valeurs : ${values.join(", ")}`)
      : { ok: true, value: found };
  });
