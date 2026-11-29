import { Buffer } from "node:buffer";
import { describe, expect, it, vi } from "vitest";
import { body, compose, errors, json, readBody } from "../../src/index.ts";
import type { Context } from "../../src/index.ts";

const fakeContext = (
  contentType: string | undefined,
  stream: AsyncIterable<Buffer>,
  maxBytes = 1024,
): Context => ({
  headers: contentType === undefined ? {} : { "content-type": contentType },
  raw: { body: stream },
  config: { body: { maxBytes } },
}) as Context;

const responseData = (response: Awaited<ReturnType<ReturnType<typeof compose>>>) => {
  if (response.body.kind !== "data") throw new Error("La réponse devrait être JSON");
  return response.body.data;
};

const bytes = (...values: string[]): AsyncIterable<Buffer> => (async function* () {
  for (const value of values) yield Buffer.from(value);
})();

describe("readBody", () => {
  it("concatène le flux et compte les octets reçus", async () => {
    const result = await readBody(bytes("é", "x"), 3);

    expect(result).toEqual(Buffer.from("éx"));
    expect(result.length).toBe(3);
  });

  it("arrête la lecture dès que la limite est dépassée", async () => {
    let yielded = 0;
    const stream = (async function* () {
      yielded += 1;
      yield Buffer.from("123");
      yielded += 1;
      yield Buffer.from("456");
      yielded += 1;
      yield Buffer.from("789");
    })();

    await expect(readBody(stream, 4)).rejects.toMatchObject({
      status: 413,
      code: "PAYLOAD_TOO_LARGE",
    });
    expect(yielded).toBe(2);
  });
});

describe("body", () => {
  it("parse application/json en unknown et transmet le résultat avec next()", async () => {
    const controller = vi.fn((ctx: Context) => json({ body: ctx.body }));
    const handler = compose([body()], controller);

    const response = await handler(fakeContext("Application/JSON; charset=utf-8", bytes('{"count":3}')));

    expect(responseData(response)).toEqual({ body: { count: 3 } });
    expect(controller).toHaveBeenCalledOnce();
  });

  it("transmet undefined pour un corps JSON vide", async () => {
    let controllerBody: unknown = "not updated";
    const handler = compose([body()], (ctx) => {
      controllerBody = ctx.body;
      return json(null);
    });

    await handler(fakeContext("application/json", bytes()));

    expect(controllerBody).toBeUndefined();
  });

  it("laisse multipart/form-data intact pour le middleware de téléversement", async () => {
    let consumed = false;
    const stream = (async function* () {
      consumed = true;
      yield Buffer.from("multipart data");
    })();
    const handler = compose([body()], () => json(null));

    await handler(fakeContext("multipart/form-data; boundary=abc", stream));

    expect(consumed).toBe(false);
  });

  it("laisse aussi les corps sans content-type au middleware suivant", async () => {
    let consumed = false;
    const stream = (async function* () {
      consumed = true;
      yield Buffer.from("plain text");
    })();
    const handler = compose([body()], () => json(null));

    await handler(fakeContext(undefined, stream));

    expect(consumed).toBe(false);
  });

  it("convertit un JSON invalide en réponse 400 standardisée", async () => {
    const handler = compose([errors(vi.fn()), body()], () => json(null));

    const response = await handler(fakeContext("application/json", bytes("{invalid")));

    expect(response.status).toBe(400);
    expect(responseData(response)).toEqual({
      error: {
        code: "INVALID_JSON",
        message: "Le corps n'est pas un JSON valide",
        details: [],
      },
    });
  });

  it("renvoie 413 sans lire les morceaux suivants au-delà de la limite", async () => {
    let yielded = 0;
    const stream = (async function* () {
      yielded += 1;
      yield Buffer.from("123");
      yielded += 1;
      yield Buffer.from("456");
      yielded += 1;
      yield Buffer.from("789");
    })();
    const handler = compose([errors(vi.fn()), body()], () => json(null));

    const response = await handler(fakeContext("application/json", stream, 4));

    expect(response.status).toBe(413);
    expect(responseData(response)).toMatchObject({
      error: { code: "PAYLOAD_TOO_LARGE", details: [] },
    });
    expect(yielded).toBe(2);
  });
});
