import { RouteError } from "./pattern.ts";
import type { RouteTable } from "./route.ts";

export function buildUrl(
  table: RouteTable,
  name: string,
  values: Readonly<Record<string, string | number>> = {},
): string {
  const route = table.byName.get(name);
  if (!route) {
    throw new RouteError(name, `Route inconnue : « ${name} »`);
  }

  const parts = route.segments.map((segment) => {
    if (segment.kind === "static") return segment.value;

    const raw = values[segment.name];
    if (raw === undefined) {
      throw new RouteError(
        route.path,
        `Paramètre « ${segment.name} » manquant pour la route « ${name} »`,
      );
    }
    const text = String(raw);

    if (segment.kind === "rest") {
      return text.split("/").map(encodeURIComponent).join("/");
    }
    if (text === "") {
      throw new RouteError(
        route.path,
        `Paramètre « ${segment.name} » vide pour la route « ${name} »`,
      );
    }
    return encodeURIComponent(text) + segment.suffix;
  });

  return "/" + parts.join("/");
}
