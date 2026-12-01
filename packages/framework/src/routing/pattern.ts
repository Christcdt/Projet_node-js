export class RouteError extends Error {
  readonly path: string;

  constructor(path: string, message: string) {
    super(`${message} dans ${path}`);
    this.name = "RouteError";
    this.path = path;
  }
}

export type Segment =
  | Readonly<{ kind: "static"; value: string }>
  | Readonly<{ kind: "param"; name: string; suffix: string }>
  | Readonly<{ kind: "rest"; name: string }>;

const PARAM = /^\{([A-Za-z_][A-Za-z0-9_]*)(\*)?\}([^{}]*)$/;
const EMPTY_PARAM = /^\{\*?\}$/;

function unpairedBraceMessage(part: string): string | undefined {
  let depth = 0;

  for (const character of part) {
    if (character === "{") {
      depth += 1;
    } else if (character === "}") {
      if (depth === 0) {
        return "Accolade fermante sans ouverture";
      }
      depth -= 1;
    }
  }

  return depth > 0 ? "Accolade non fermée" : undefined;
}

export function compilePattern(path: string): readonly Segment[] {
  if (path === "") {
    throw new RouteError(path, "Chemin vide");
  }

  const parts = path.split("/").filter((part) => part !== "");
  const seen = new Set<string>();

  return Object.freeze(
    parts.map((part, index): Segment => {
      if (!part.includes("{") && !part.includes("}")) {
        return { kind: "static", value: part };
      }

      if (EMPTY_PARAM.test(part)) {
        throw new RouteError(path, "Nom de paramètre vide");
      }

      const match = PARAM.exec(part);
      if (!match) {
        const braceError = unpairedBraceMessage(part);
        throw new RouteError(path, braceError ?? `Motif invalide « ${part} »`);
      }

      const closingIndex = part.indexOf("}");
      const star = match[2] === "*";
      const name = part.slice(1, closingIndex - Number(star));
      const suffix = part.slice(closingIndex + 1);

      if (seen.has(name)) {
        throw new RouteError(path, `Paramètre {${name}} dupliqué`);
      }
      seen.add(name);

      if (star) {
        if (index !== parts.length - 1 || suffix !== "") {
          throw new RouteError(path, `{${name}*} doit terminer le chemin`);
        }
        return { kind: "rest", name };
      }

      return { kind: "param", name, suffix };
    }),
  );
}
