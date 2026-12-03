import { describe, expect, it, vi } from "vitest";
import { createHandler, errors, HttpError, json, logger, Route } from "../../src/index.ts";
import { compose } from "../../src/middleware/compose.ts";
import type { Context, FrameworkConfig, HttpResponse } from "../../src/http/types.ts";
import type { LogLine } from "../../src/middleware/logger.ts";

const context = (metrics?: Context["metrics"]): Context =>
  ({
    ip: "192.0.2.15",
    method: "GET",
    path: "/v2/journeys/42?email=private@example.test",
    headers: {
      "user-agent": "Carnet test client",
      authorization: "Bearer do-not-log",
    },
    route: { name: "journeys.show", version: 2, pattern: "/v2/journeys/:id" },
    metrics,
  }) as unknown as Context;

describe("logger", () => {
  it("records request details without the query, body, or authorization header", async () => {
    const lines: LogLine[] = [];
    const requestMetric = vi.fn();
    const handler = compose(
      [logger((line) => lines.push(line))],
      () => json({ private: "request body must not be logged" }),
    );

    const response = await handler(context({ request: requestMetric }));

    expect(response.status).toBe(200);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      ip: "192.0.2.15",
      method: "GET",
      url: "/v2/journeys/42",
      userAgent: "Carnet test client",
      status: 200,
      route: "journeys.show",
    });
    expect(requestMetric).toHaveBeenCalledWith(lines[0]?.ms, 200);
    expect(JSON.stringify(lines[0])).not.toContain("private@example.test");
    expect(JSON.stringify(lines[0])).not.toContain("do-not-log");
    expect(JSON.stringify(lines[0])).not.toContain("request body");
  });

  it.each([404, 405, 429])("records HTTP status %i", async (status) => {
    const lines: Array<{ status: number }> = [];
    const response: HttpResponse = {
      status,
      headers: {},
      body: { kind: "empty" },
    };
    const handler = compose([logger((line) => lines.push(line))], () => response);

    await handler(context());

    expect(lines).toEqual([expect.objectContaining({ status })]);
  });

  it("logs the status produced by an inner errors middleware", async () => {
    const lines: Array<{ status: number }> = [];
    const handler = compose(
      [logger((line) => lines.push(line)), errors(vi.fn())],
      () => {
        throw new HttpError(404, "NOT_FOUND", "Introuvable");
      },
    );

    await handler(context());

    expect(lines).toEqual([expect.objectContaining({ status: 404 })]);
  });

  it("logs a rejected next() with the fallback status", async () => {
    const lines: LogLine[] = [];
    const handler = compose(
      [logger((line) => lines.push(line))],
      () => {
        throw new Error("controller failed");
      },
    );

    await expect(handler(context())).rejects.toThrow("controller failed");

    expect(lines).toEqual([expect.objectContaining({ status: 500 })]);
  });

  it("uses the JSON console sink and fallback route and user agent values", async () => {
    const consoleLog = vi.spyOn(console, "log").mockImplementation(() => {});
    const sparseContext = {
      ...context(),
      path: "/health",
      headers: {},
      route: { name: undefined, version: false, pattern: "" },
      metrics: {},
    } as unknown as Context;
    const handler = compose([logger()], () => json({ ok: true }));

    await handler(sparseContext);

    expect(consoleLog).toHaveBeenCalledWith(
      expect.stringContaining('"userAgent":"-"'),
    );
    expect(consoleLog).toHaveBeenCalledWith(expect.stringContaining('"route":"-"'));
    consoleLog.mockRestore();
  });

  it("passes injected metrics through the kernel context", async () => {
    const requestMetric = vi.fn();
    const lines: LogLine[] = [];
    Route.get("/ping", () => json({ ok: true })).name("ping");
    const handler = createHandler(
      Route.freeze({ defaultVersion: 1 }),
      { api: { defaultVersion: 1 } } as FrameworkConfig,
      [logger((line) => lines.push(line))],
      { request: requestMetric },
    );

    const response = await handler({
      method: "GET",
      url: "/v1/ping",
      headers: { "user-agent": "test" },
      ip: "192.0.2.1",
      body: (async function* () {})(),
    });

    expect(response.status).toBe(200);
    expect(lines[0]?.route).toBe("ping");
    expect(requestMetric).toHaveBeenCalledWith(lines[0]?.ms, 200);
  });
});
