import { EventEmitter } from "node:events";
import type { ServerResponse } from "node:http";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { compose, json, noContent } from "../../src/index.ts";
import { writeResponse } from "../../src/kernel/node-adapter.ts";
import type { Context, HttpResponse } from "../../src/index.ts";

class FakeServerResponse extends EventEmitter {
  headersSent = false;
  writableEnded = false;
  writableFinished = false;
  destroyed = false;
  statusCode: number | undefined;
  headers: Readonly<Record<string, string>> = {};
  chunks: (string | Buffer)[] = [];

  writeHead = vi.fn((status: number, headers: Record<string, string>) => {
    this.headersSent = true;
    this.statusCode = status;
    this.headers = headers;
    return this;
  });

  write = vi.fn((chunk: string | Buffer) => {
    this.chunks.push(chunk);
    return true;
  });

  end = vi.fn((chunk?: string | Buffer) => {
    if (chunk !== undefined) this.chunks.push(chunk);
    this.writableEnded = true;
    this.writableFinished = true;
    this.emit("finish");
    return this;
  });

  destroy = vi.fn(() => {
    this.destroyed = true;
    this.emit("close");
    return this;
  });
}

const fakeContext = (): Context => ({ config: { env: "test" } }) as Context;

const response = (data: unknown): HttpResponse => json(data);

describe("writeResponse", () => {
  it("écrit une fois la réponse renvoyée par un middleware qui court-circuite", async () => {
    const controller = vi.fn(() => json({ from: "controller" }));
    const handler = compose(
      [async () => json({ from: "middleware" }, 202)],
      controller,
    );
    const res = new FakeServerResponse();

    await writeResponse(res as unknown as ServerResponse, handler(fakeContext()));

    expect(controller).not.toHaveBeenCalled();
    expect(res.writeHead).toHaveBeenCalledTimes(1);
    expect(res.writeHead).toHaveBeenCalledWith(202, {
      "content-type": "application/json; charset=utf-8",
    });
    expect(res.end).toHaveBeenCalledTimes(1);
    expect(res.chunks).toEqual(['{"from":"middleware"}']);
  });

  it("n’écrit qu’une fois après le retour d’un middleware qui appelle next()", async () => {
    const handler = compose(
      [async (_ctx, next) => {
        const prepared = json({ from: "middleware" }, 203);
        await next();
        return prepared;
      }],
      () => json({ from: "controller" }),
    );
    const res = new FakeServerResponse();

    await writeResponse(res as unknown as ServerResponse, handler(fakeContext()));

    expect(res.writeHead).toHaveBeenCalledTimes(1);
    expect(res.writeHead).toHaveBeenCalledWith(203, {
      "content-type": "application/json; charset=utf-8",
    });
    expect(res.end).toHaveBeenCalledTimes(1);
    expect(res.chunks).toEqual(['{"from":"middleware"}']);
  });

  it("convertit un rejet différé en réponse 500 sans unhandledRejection", async () => {
    const unhandled = vi.fn();
    const onUnhandled = (reason: unknown): void => unhandled(reason);
    process.on("unhandledRejection", onUnhandled);
    const res = new FakeServerResponse();

    try {
      const handler = compose(
        [],
        () => new Promise<HttpResponse>((_resolve, reject) => {
          setTimeout(() => reject(new Error("tard")), 5);
        }),
      );

      await writeResponse(res as unknown as ServerResponse, handler(fakeContext()));
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(res.statusCode).toBe(500);
      expect(res.chunks).toEqual([
        '{"error":{"code":"INTERNAL_ERROR","message":"Erreur interne","details":[]}}',
      ]);
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("sérialise avant les en-têtes et peut répondre 500 si la sérialisation échoue", async () => {
    const broken = json({ value: true });
    const res = new FakeServerResponse();
    const serializer = {
      ...broken.body.kind === "data" ? broken.body.serializer : {},
      contentType: "application/json",
      serialize: () => {
        throw new Error("serialization failed");
      },
    };
    const pending = Promise.resolve({
      ...broken,
      body: { kind: "data" as const, data: {}, serializer },
    });

    await writeResponse(res as unknown as ServerResponse, pending);

    expect(res.statusCode).toBe(500);
    expect(res.writeHead).toHaveBeenCalledTimes(1);
    expect(res.chunks).toEqual([
      '{"error":{"code":"INTERNAL_ERROR","message":"Erreur interne","details":[]}}',
    ]);
  });

  it("n’envoie pas le corps pour HEAD tout en gardant sa longueur", async () => {
    const res = new FakeServerResponse();

    await writeResponse(res as unknown as ServerResponse, Promise.resolve(json("é")), "HEAD");

    expect(res.headers).toMatchObject({ "content-length": "4" });
    expect(res.end).toHaveBeenCalledWith(undefined);
    expect(res.chunks).toEqual([]);
  });

  it("préserve le Content-Length fourni pour HEAD", async () => {
    const res = new FakeServerResponse();
    const out = { ...json("abc"), headers: { "Content-Length": "12" } };

    await writeResponse(res as unknown as ServerResponse, Promise.resolve(out), "HEAD");

    expect(res.headers["Content-Length"]).toBe("12");
    expect(res.end).toHaveBeenCalledWith(undefined);
  });

  it("calcule la longueur en octets d’un Buffer pour HEAD", async () => {
    const res = new FakeServerResponse();
    const out = {
      status: 200,
      headers: {},
      body: {
        kind: "data" as const,
        data: null,
        serializer: {
          contentType: "application/octet-stream",
          serialize: () => Buffer.from([1, 2, 3]),
        },
      },
    };

    await writeResponse(res as unknown as ServerResponse, Promise.resolve(out), "HEAD");

    expect(res.headers["content-length"]).toBe("3");
    expect(res.end).toHaveBeenCalledWith(undefined);
  });

  it("renvoie une réponse vide sans Content-Type pour un corps empty", async () => {
    const res = new FakeServerResponse();

    await writeResponse(res as unknown as ServerResponse, Promise.resolve(noContent()));

    expect(res.writeHead).toHaveBeenCalledWith(204, {});
    expect(res.end).toHaveBeenCalledWith(undefined);
  });

  it("convertit JSON.stringify(undefined) en réponse 204 sans corps", async () => {
    const res = new FakeServerResponse();

    await writeResponse(
      res as unknown as ServerResponse,
      Promise.resolve(json(undefined)),
    );

    expect(res.writeHead).toHaveBeenCalledWith(204, {});
    expect(res.end).toHaveBeenCalledWith(undefined);
    expect(res.chunks).toEqual([]);
  });

  it("respecte le garde si les en-têtes sont déjà envoyés", async () => {
    const res = new FakeServerResponse();
    res.headersSent = true;
    const stream = new PassThrough();
    const destroy = vi.spyOn(stream, "destroy");
    const out: HttpResponse = {
      status: 200,
      headers: {},
      body: { kind: "stream", stream, contentType: "text/plain" },
    };

    await writeResponse(res as unknown as ServerResponse, Promise.resolve(out));

    expect(res.writeHead).not.toHaveBeenCalled();
    expect(destroy).toHaveBeenCalled();
  });

  it("pose le type de contenu d’un flux et conserve sa longueur", async () => {
    const stream = new PassThrough();
    const res = new FakeServerResponse();
    const out: HttpResponse = {
      status: 200,
      headers: { "content-length": "123" },
      body: { kind: "stream", stream, contentType: "image/png" },
    };

    await writeResponse(res as unknown as ServerResponse, Promise.resolve(out));

    expect(res.writeHead).toHaveBeenCalledWith(200, {
      "content-type": "image/png",
      "content-length": "123",
    });
    stream.destroy();
  });

  it("respecte aussi le garde si la réponse est déjà terminée", async () => {
    const res = new FakeServerResponse();
    res.writableEnded = true;

    await writeResponse(res as unknown as ServerResponse, Promise.resolve(json(null)));

    expect(res.writeHead).not.toHaveBeenCalled();
    expect(res.end).not.toHaveBeenCalled();
  });

  it("détruit le flux pour une réponse HEAD et détruit la réponse si le flux échoue", async () => {
    const headStream = new PassThrough();
    const headDestroy = vi.spyOn(headStream, "destroy");
    const headResponse = new FakeServerResponse();
    const headOut: HttpResponse = {
      status: 200,
      headers: {},
      body: { kind: "stream", stream: headStream, contentType: "text/plain" },
    };

    await writeResponse(headResponse as unknown as ServerResponse, Promise.resolve(headOut), "HEAD");

    expect(headDestroy).toHaveBeenCalled();
    expect(headResponse.end).toHaveBeenCalledOnce();

    const stream = new PassThrough();
    const res = new FakeServerResponse();
    const out: HttpResponse = {
      status: 200,
      headers: {},
      body: { kind: "stream", stream, contentType: "text/plain" },
    };

    await writeResponse(res as unknown as ServerResponse, Promise.resolve(out));
    stream.emit("error", new Error("stream failed"));

    expect(res.destroy).toHaveBeenCalled();
  });

  it("ne détruit pas un flux déjà terminé lorsque la réponse ferme", async () => {
    const stream = new PassThrough();
    const destroy = vi.spyOn(stream, "destroy");
    const res = new FakeServerResponse();
    const out: HttpResponse = {
      status: 200,
      headers: {},
      body: { kind: "stream", stream, contentType: "text/plain" },
    };

    await writeResponse(res as unknown as ServerResponse, Promise.resolve(out));
    res.writableFinished = true;
    res.emit("close");

    expect(destroy).not.toHaveBeenCalled();
    stream.destroy();
  });

  it("détruit le flux si le client ferme la réponse avant sa fin", async () => {
    const stream = new PassThrough();
    const destroy = vi.spyOn(stream, "destroy");
    const res = new FakeServerResponse();
    const out: HttpResponse = {
      status: 200,
      headers: {},
      body: { kind: "stream", stream, contentType: "text/plain" },
    };

    await writeResponse(res as unknown as ServerResponse, Promise.resolve(out));
    res.emit("close");

    expect(destroy).toHaveBeenCalled();
  });
});
