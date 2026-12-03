import type { ServerResponse } from "node:http";
import { expect, test } from "vitest";
import { writeResponse } from "../../src/kernel/node-adapter.ts";
import {
  htmlSerializer,
  jsonSerializer,
  respond,
  textSerializer,
} from "../../src/http/serializers.ts";
import type { Serializer } from "../../src/http/serializers.ts";

class CapturedResponse {
  headersSent = false;
  writableEnded = false;
  statusCode = 0;
  headers: Readonly<Record<string, string>> = {};
  chunks: (string | Buffer)[] = [];

  writeHead(status: number, headers: Record<string, string>): this {
    this.headersSent = true;
    this.statusCode = status;
    this.headers = headers;
    return this;
  }

  end(chunk?: string | Buffer): this {
    if (chunk !== undefined) this.chunks.push(chunk);
    this.writableEnded = true;
    return this;
  }
}

test("JSON, texte et HTML annoncent et sérialisent leurs types de contenu", () => {
  expect(jsonSerializer.contentType).toBe("application/json; charset=utf-8");
  expect(jsonSerializer.serialize({ ok: true })).toBe('{"ok":true}');
  expect(jsonSerializer.serialize(undefined)).toBeUndefined();
  expect(textSerializer.contentType).toBe("text/plain; charset=utf-8");
  expect(textSerializer.serialize(42)).toBe("42");
  expect(htmlSerializer.contentType).toBe("text/html; charset=utf-8");
  expect(htmlSerializer.serialize("<p>x</p>")).toBe("<p>x</p>");
});

test("respond construit une réponse avec le sérialiseur et le statut choisis", () => {
  const response = respond("hello", textSerializer, 201);

  expect(response).toEqual({
    status: 201,
    headers: {},
    body: { kind: "data", data: "hello", serializer: textSerializer },
  });
});

test("un sérialiseur CSV local au test fonctionne sans modifier le framework", async () => {
  const csv: Serializer = {
    contentType: "text/csv; charset=utf-8",
    serialize: (data) =>
      Array.isArray(data)
        ? data
            .map((row) =>
              Object.values(row as Record<string, unknown>).join(","),
            )
            .join("\n")
        : "",
  };
  const response = respond([{ a: 1, b: 2 }], csv);
  const captured = new CapturedResponse();

  await writeResponse(
    captured as unknown as ServerResponse,
    Promise.resolve(response),
  );

  expect(captured.statusCode).toBe(200);
  expect(captured.headers["content-type"]).toBe("text/csv; charset=utf-8");
  expect(captured.chunks.join("")).toBe("1,2");
});
