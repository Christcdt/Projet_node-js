import { ValidationError } from "./errors.ts";

export type Issue = Readonly<{ path: string; code: string; message: string }>; 
export type Result<T> = { ok: true; value: T } | { ok: false; issues: readonly Issue[] };

export type Schema<T> = Readonly<{
  run: (input: unknown, path: string) => Result<T>;
  safeParse: (input: unknown) => Result<T>;
  parse: (input: unknown) => T; 
  refine: (check: (value: T) => boolean, message: string) => Schema<T>; // <-- Ajouté ici
}>;

export type Infer<S> = S extends Schema<infer T> ? T : never;

export const fail = (path: string, code: string, message: string): Result<never> =>
  ({ ok: false, issues: [{ path, code, message }] });

export function schema<T>(runFn: (input: unknown, path: string) => Result<T>): Schema<T> {
    return {
        run: runFn,
        safeParse: (input: unknown) => runFn(input, ""),
        parse: (input: unknown) => {
            const result = runFn(input, "");
            if (!result.ok) throw new ValidationError(result.issues);
            return result.value;
        },
        // Ajout de la méthode refine
        refine: (check: (value: T) => boolean, message: string) => {
            return schema((input, path) => {
                const result = runFn(input, path);
                if (!result.ok) return result;
                if (!check(result.value)) {
                    return fail(path, "refine", message);
                }
                return result;
            });
        }
    };
}