import type { QueryParams } from "./types.ts";

export function queryParams(search: string): QueryParams {
  const params = new URLSearchParams(search);
  return Object.freeze({
    get: (key: string) => params.get(key) ?? undefined,
    getAll: (key: string) => params.getAll(key),
    has: (key: string) => params.has(key),
    int: (key: string, fallback: number) => {
      const raw = params.get(key);
      if (raw === null || raw.trim() === "") return fallback;
      const value = Number(raw);
      return Number.isSafeInteger(value) ? value : fallback;
    },
    toObject: () => Object.fromEntries(params),
  });
}
