import { Buffer } from "node:buffer";
import { HttpError } from "../http/errors.ts";

export type MultipartPart = Readonly<{
  name: string;
  filename: string | undefined;
  contentType: string | undefined;
  content: Buffer;
}>;

export type MultipartBody = Readonly<{
  fields: Readonly<Record<string, string | readonly string[]>>;
  parts: readonly MultipartPart[];
}>;

export function extractBoundary(contentType: string): string | undefined {
  const match = /multipart\/form-data\s*;\s*boundary="?([^";]+)"?/i.exec(
    contentType,
  );
  return match?.[1];
}

const HEADER_BREAK = Buffer.from("\r\n\r\n");
const CRLF = Buffer.from("\r\n");

function parseHeaders(raw: Buffer): Readonly<Record<string, string>> {
  const headers: Record<string, string> = {};
  for (const line of raw.toString("latin1").split("\r\n")) {
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    headers[line.slice(0, colon).trim().toLowerCase()] = line
      .slice(colon + 1)
      .trim();
  }
  return headers;
}

const disposParam = (disposition: string, key: string): string | undefined => {
  const match = new RegExp(`${key}="([^"]*)"`).exec(disposition);
  return match?.[1];
};

function parsePart(part: Buffer): MultipartPart | undefined {
  const split = part.indexOf(HEADER_BREAK);
  if (split === -1) return undefined;
  const headers = parseHeaders(part.subarray(0, split));
  const disposition = headers["content-disposition"] ?? "";
  const name = disposParam(disposition, "name");
  if (name === undefined) return undefined;

  const content = part.subarray(split + HEADER_BREAK.length);
  return {
    name,
    filename: disposParam(disposition, "filename"),
    contentType: headers["content-type"],
    content: content.subarray(
      0,
      content.subarray(content.length - CRLF.length).equals(CRLF)
        ? content.length - CRLF.length
        : content.length,
    ),
  };
}

export function parseMultipart(body: Buffer, boundary: string): MultipartBody {
  const delimiter = Buffer.from(`--${boundary}`);
  const parts: MultipartPart[] = [];
  const fields: Record<string, string | readonly string[]> = {};

  let cursor = body.indexOf(delimiter);
  if (cursor === -1) {
    throw new HttpError(400, "INVALID_MULTIPART", "Frontière multipart absente");
  }
  cursor += delimiter.length;

  while (cursor < body.length) {
    if (body.subarray(cursor, cursor + 2).equals(Buffer.from("--"))) break;
    if (body.subarray(cursor, cursor + 2).equals(CRLF)) cursor += 2;

    const next = body.indexOf(delimiter, cursor);
    if (next === -1) break;
    const part = parsePart(body.subarray(cursor, next));
    if (part !== undefined) {
      if (part.filename === undefined) {
        const value = part.content.toString("utf8");
        const previous = fields[part.name];
        if (previous === undefined) {
          fields[part.name] = value;
        } else if (typeof previous === "string") {
          fields[part.name] = [previous, value];
        } else {
          fields[part.name] = [...previous, value];
        }
      } else {
        parts.push(part);
      }
    }
    cursor = next + delimiter.length;
  }

  return { fields, parts };
}
