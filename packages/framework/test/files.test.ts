import { expect, test } from "vitest";
import { Buffer } from "node:buffer";
import { Readable } from "node:stream";
import { symlink, writeFile, mkdir, readFile, readdir, rm } from "node:fs/promises";
import { basename, join } from "node:path";
import { tmpdir } from "node:os";
import {
  extractBoundary,
  parseMultipart,
} from "../src/files/multipart.ts";
import {
  detectFileType,
  removeStoredUpload,
  safeJoin,
  storeUpload,
} from "../src/files/store.ts";
import { serveFile, typeFromExt } from "../src/files/serve.ts";
import { upload } from "../src/middleware/upload.ts";
import { compose } from "../src/middleware/compose.ts";
import { HttpError } from "../src/http/errors.ts";
import type { Context, Controller } from "../src/http/types.ts";
import { currentUploadDir } from "./helpers/context.js";
import { Route } from "../src/routing/route.ts";
import { createRouteTree } from "../src/routing/tree.ts";
import { resolve } from "../src/routing/resolve.ts";
import { array, object, withDefault } from "../src/validation/composites.ts";
import type { Infer } from "../src/validation/core.ts";
import { string } from "../src/validation/scalars.ts";

const uploads = () => ({
  dir: currentUploadDir(),
  maxBytes: 1024 * 1024,
  allowedTypes: ["image/jpeg", "image/png", "image/webp"],
});

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from("fake-png-data"),
]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from("jfif")]);
const WEBP = Buffer.concat([
  Buffer.from("RIFF"),
  Buffer.from([0, 0, 0, 0]),
  Buffer.from("WEBP"),
  Buffer.from("data"),
]);

const multipartBody = (parts: ReadonlyArray<{
  name: string;
  filename?: string;
  contentType?: string;
  content: Buffer | string;
}>) => {
  const chunks: Buffer[] = [];
  for (const p of parts) {
    chunks.push(Buffer.from("--B\r\n"));
    chunks.push(
      Buffer.from(
        `Content-Disposition: form-data; name="${p.name}"` +
          (p.filename === undefined ? "" : `; filename="${p.filename}"`) +
          "\r\n",
      ),
    );
    if (p.contentType !== undefined) {
      chunks.push(Buffer.from(`Content-Type: ${p.contentType}\r\n`));
    }
    chunks.push(Buffer.from("\r\n"));
    chunks.push(
      Buffer.isBuffer(p.content) ? p.content : Buffer.from(p.content),
    );
    chunks.push(Buffer.from("\r\n"));
  }
  chunks.push(Buffer.from("--B--"));
  return Buffer.concat(chunks);
};

test("extractBoundary reads plain and quoted boundaries, rejects non-multipart", () => {
  expect(extractBoundary('multipart/form-data; boundary=----X')).toBe("----X");
  expect(extractBoundary('multipart/form-data; boundary="B"')).toBe("B");
  expect(extractBoundary("application/json")).toBeUndefined();
});

test("parseMultipart separates text fields and file parts", () => {
  const body = multipartBody([
    { name: "title", content: "Lisbonne" },
    { name: "cover", filename: "../../etc/passwd.png", contentType: "image/png", content: PNG },
    { name: "ignored-no-disposition", content: "" },
  ]);
  const parsed = parseMultipart(body, "B");
  expect(parsed.fields["title"]).toBe("Lisbonne");
  expect(parsed.parts).toHaveLength(1);
  expect(parsed.parts[0]?.name).toBe("cover");
  expect(parsed.parts[0]?.filename).toBe("../../etc/passwd.png");
  expect(parsed.parts[0]?.content.equals(PNG)).toBe(true);
});

test("parseMultipart skips malformed parts and tolerates a missing epilogue", () => {
  const body = Buffer.concat([
    Buffer.from("--B\r\n"),
    Buffer.from("garbage-line\r\n"),                    // en-tête sans deux-points
    Buffer.from("Content-Disposition: form-data\r\n"),   // sans name=
    Buffer.from("\r\ncontent\r\n"),
    Buffer.from("--B\r\n"),
    Buffer.from("no-headers-here"),                      // pas de \r\n\r\n
    Buffer.from("--B--"),
  ]);
  const parsed = parseMultipart(body, "B");
  expect(parsed.parts).toHaveLength(0);
  expect(parsed.fields).toEqual({});

  // corps tronqué sans délimiteur final : la partie est ignorée
  const open = Buffer.from("--B\r\nContent-Disposition: form-data; name=\"t\"\r\n\r\nv\r\n");
  expect(parseMultipart(open, "B").fields).toEqual({});

  // partie sans Content-Disposition du tout
  const noDispo = Buffer.concat([
    Buffer.from("--B\r\n"),
    Buffer.from("Content-Type: text/plain\r\n\r\nx\r\n"),
    Buffer.from("--B--"),
  ]);
  expect(parseMultipart(noDispo, "B").parts).toHaveLength(0);

  // contenu de fichier qui ne finit pas par CRLF + padding après délimiteur
  const odd = Buffer.concat([
    Buffer.from("--B \r\n"),
    Buffer.from('Content-Disposition: form-data; name="f"; filename="a.png"\r\n\r\n'),
    Buffer.from("X"),
    Buffer.from("--B--"),
  ]);
  const oddParsed = parseMultipart(odd, "B");
  expect(oddParsed.parts[0]?.content.toString()).toBe("X");
});

test("parseMultipart rejects a body without the declared boundary", () => {
  expect(() => parseMultipart(Buffer.from("nothing"), "B")).toThrow(HttpError);
  expect(() => parseMultipart(Buffer.from("nothing"), "B")).toThrow(
    "Frontière multipart absente",
  );
});

test("detectFileType reads byte signatures, not names", () => {
  expect(detectFileType(JPG)?.type).toBe("image/jpeg");
  expect(detectFileType(PNG)?.type).toBe("image/png");
  expect(detectFileType(WEBP)?.type).toBe("image/webp");
  expect(detectFileType(Buffer.from("plain text"))).toBeUndefined();
  expect(detectFileType(Buffer.from([0xff]))).toBeUndefined();
});

test("storeUpload writes under a generated UUID name and rejects bad types", async () => {
  const stored = await storeUpload(PNG, uploads());
  expect(stored.name).toMatch(/^[0-9a-f-]{36}\.png$/);
  expect(stored.type).toBe("image/png");
  expect(stored.size).toBe(PNG.length);
  const onDisk = await readFile(join(currentUploadDir(), stored.name));
  expect(onDisk.equals(PNG)).toBe(true);

  await expect(
    storeUpload(Buffer.from("not an image"), uploads()),
  ).rejects.toMatchObject({ status: 415, code: "UNSUPPORTED_MEDIA_TYPE" });
  await expect(
    storeUpload(JPG, { ...uploads(), allowedTypes: ["image/png"] }),
  ).rejects.toMatchObject({ status: 415 });
});

test("removeStoredUpload ignores a file that has already been removed", async () => {
  await expect(
    removeStoredUpload(
      { name: "already-removed.png", type: "image/png", size: 0 },
      uploads(),
    ),
  ).resolves.toBeUndefined();
});

test("removeStoredUpload reports failures other than a missing file", async () => {
  await mkdir(join(currentUploadDir(), "not-a-file"));
  await expect(
    removeStoredUpload(
      { name: "not-a-file", type: "image/png", size: 0 },
      uploads(),
    ),
  ).rejects.toMatchObject({ code: expect.stringMatching(/EISDIR|EPERM/) });
});

test("safeJoin refuses forged paths outside the root", async () => {
  const dir = currentUploadDir();
  expect(() => safeJoin(dir, "../../etc/passwd")).toThrow(
    expect.objectContaining({ status: 404 }) as unknown,
  );
  expect(() => safeJoin(dir, "..")).toThrow(HttpError);
  expect(() => safeJoin(dir, "/etc/passwd")).toThrow(HttpError);
  expect(safeJoin(dir, "sub/file.png")).toBe(join(dir, "sub", "file.png"));
  expect(safeJoin(dir, dir)).toBe(dir);
});

const ctxFor = (
  path: string,
  requestPath = `/files/${path}`,
): Context<Readonly<{ path: string }>> =>
  ({
    path: requestPath,
    params: { path },
    config: { uploads: uploads() },
  }) as unknown as Context<Readonly<{ path: string }>>;

test("serveFile streams an existing file with headers", async () => {
  const target = join(currentUploadDir(), "photo.png");
  await writeFile(target, PNG);

  const res = await serveFile(ctxFor("photo.png"));
  expect(res.status).toBe(200);
  expect(res.headers["content-length"]).toBe(String(PNG.length));
  expect(res.headers["cache-control"]).toContain("private");
  if (res.body.kind !== "stream") throw new Error("expected stream");
  expect(res.body.contentType).toBe("image/png");
  res.body.stream.destroy();
});

test("serveFile rejects escapes, directories, missing files and symlinks", async () => {
  await expect(serveFile(ctxFor("../secret.png"))).rejects.toMatchObject({
    status: 404,
  });
  await expect(serveFile(ctxFor("missing.png"))).rejects.toMatchObject({
    status: 404,
  });
  await mkdir(join(currentUploadDir(), "adir"));
  await expect(serveFile(ctxFor("adir"))).rejects.toMatchObject({
    status: 404,
  });

  const outsideDir = join(tmpdir(), `outside-${process.pid}-${Date.now()}`);
  try {
    await mkdir(outsideDir);
    await writeFile(join(outsideDir, "secret.png"), PNG);
    await symlink(outsideDir, join(currentUploadDir(), "link"), "junction");
    await expect(serveFile(ctxFor("link/secret.png"))).rejects.toMatchObject({
      status: 404,
    });
  } finally {
    await rm(outsideDir, { recursive: true, force: true });
  }
});

test("serveFile rejects traversal, absolute and repeated-slash URLs after route decoding", async () => {
  const tree = createRouteTree([
    { path: "/files/{path*}", method: "GET", handler: "files.show" },
  ]);
  const request = async (url: string): Promise<void> => {
    const result = resolve(tree, "GET", url);
    if (result.kind !== "found") throw new Error("expected /files route match");
    await expect(serveFile(ctxFor(result.params["path"] ?? "", url))).rejects.toMatchObject({
      status: 404,
    });
  };

  await request("/files/..%2F..%2Fetc%2Fpasswd");
  await request("/files/../../etc/passwd");
  await request("/files/%2Fetc/passwd");
  await request("/files//etc/passwd");
});

test("serveFile falls back to resolve() when the uploads dir does not exist", async () => {
  const ctx = {
    params: { path: "x.png" },
    path: "/files/x.png",
    config: {
      uploads: {
        dir: join(currentUploadDir(), "never-created"),
        maxBytes: 1,
        allowedTypes: [],
      },
    },
  } as unknown as Context<Readonly<{ path: string }>>;
  await expect(serveFile(ctx)).rejects.toMatchObject({ status: 404 });
});

test("typeFromExt maps extensions and falls back to octet-stream", () => {
  expect(typeFromExt("a.jpg")).toBe("image/jpeg");
  expect(typeFromExt("a.PNG")).toBe("image/png");
  expect(typeFromExt("a.webp")).toBe("image/webp");
  expect(typeFromExt("a.gif")).toBe("image/gif");
  expect(typeFromExt("a.svg")).toBe("image/svg+xml");
  expect(typeFromExt("a.bin")).toBe("application/octet-stream");
  expect(typeFromExt("noext")).toBe("application/octet-stream");
});

const uploadCtx = (
  contentType: string,
  body: Buffer,
): Context =>
  ({
    headers: { "content-type": contentType },
    config: { uploads: uploads() },
    raw: { body: Readable.from([body]) },
  }) as unknown as Context;

const passthrough = () => ({ status: 200, headers: {}, body: { kind: "empty" as const } });

test("upload stores the declared field and passes fields as body", async () => {
  const body = multipartBody([
    { name: "title", content: "Rome" },
    { name: "cover", filename: "c.png", contentType: "image/png", content: PNG },
  ]);
  let received: { body: unknown; files: Context["files"] } | undefined;
  const handler = compose([upload({ field: "cover", required: true })], (ctx) => {
    received = { body: ctx.body, files: ctx.files };
    return passthrough();
  });
  await handler(
    uploadCtx('multipart/form-data; boundary="B"', body),
  );
  expect(received?.body).toEqual({ title: "Rome" });
  expect(received?.files["cover"]?.type).toBe("image/png");
  expect(received?.files["cover"]?.name).toMatch(/\.png$/);
});

test("upload ignores the client filename and stores only under its generated name", async () => {
  const outside = join(tmpdir(), `${basename(currentUploadDir())}-escape.png`);
  const body = multipartBody([
    {
      name: "cover",
      filename: `../../tmp/${basename(currentUploadDir())}-escape.png`,
      contentType: "text/plain",
      content: PNG,
    },
  ]);
  let storedName: string | undefined;
  const handler = compose([upload({ field: "cover", required: true })], (ctx) => {
    storedName = ctx.files["cover"]?.name;
    return passthrough();
  });

  try {
    await expect(readFile(outside)).rejects.toMatchObject({ code: "ENOENT" });
    await handler(uploadCtx("multipart/form-data; boundary=B", body));

    expect(storedName).toMatch(/^[0-9a-f-]{36}\.png$/);
    expect((await readFile(join(currentUploadDir(), storedName!))).equals(PNG)).toBe(true);
    await expect(readFile(outside)).rejects.toMatchObject({ code: "ENOENT" });
  } finally {
    await rm(outside, { force: true });
  }
});

test("upload rejects text disguised as a PNG by its filename and Content-Type", async () => {
  const body = multipartBody([
    {
      name: "cover",
      filename: "fake.png",
      contentType: "image/png",
      content: "this is plain text",
    },
  ]);
  const handler = compose([upload({ field: "cover", required: true })], passthrough);

  await expect(handler(uploadCtx("multipart/form-data; boundary=B", body)))
    .rejects.toMatchObject({ status: 415, code: "UNSUPPORTED_MEDIA_TYPE" });
});

test("upload removes the stored file when downstream business work fails", async () => {
  const body = multipartBody([
    { name: "cover", filename: "cover.png", content: PNG },
  ]);
  let storedName: string | undefined;
  const handler = compose([upload({ field: "cover", required: true })], (ctx) => {
    storedName = ctx.files["cover"]?.name;
    throw new HttpError(409, "CONFLICT", "Échec métier");
  });

  await expect(handler(uploadCtx("multipart/form-data; boundary=B", body)))
    .rejects.toMatchObject({ status: 409, code: "CONFLICT" });
  expect(storedName).toBeDefined();
  await expect(readFile(join(currentUploadDir(), storedName!)))
    .rejects.toMatchObject({ code: "ENOENT" });
});

test("upload removes the stored file when downstream returns an error response", async () => {
  const body = multipartBody([
    { name: "cover", filename: "cover.png", content: PNG },
  ]);
  let storedName: string | undefined;
  const handler = compose([upload({ field: "cover", required: true })], (ctx) => {
    storedName = ctx.files["cover"]?.name;
    return { status: 422, headers: {}, body: { kind: "empty" as const } };
  });

  const response = await handler(uploadCtx("multipart/form-data; boundary=B", body));
  expect(response.status).toBe(422);
  expect(storedName).toBeDefined();
  await expect(readFile(join(currentUploadDir(), storedName!)))
    .rejects.toMatchObject({ code: "ENOENT" });
});

test("upload surfaces a cleanup failure instead of hiding an orphaned file", async () => {
  const body = multipartBody([
    { name: "cover", filename: "cover.png", content: PNG },
  ]);
  const handler = compose([upload({ field: "cover", required: true })], async (ctx) => {
    const storedName = ctx.files["cover"]?.name;
    if (storedName === undefined) throw new Error("upload missing in controller");
    await rm(join(currentUploadDir(), storedName));
    await mkdir(join(currentUploadDir(), storedName));
    throw new HttpError(409, "CONFLICT", "Échec métier");
  });

  await expect(handler(uploadCtx("multipart/form-data; boundary=B", body)))
    .rejects.toBeInstanceOf(AggregateError);
});

test("upload rejects a required file when the body is not multipart", async () => {
  const handler = compose([upload({ field: "cover", required: true })], passthrough);
  await expect(
    handler(uploadCtx("application/json", Buffer.from("{}"))),
  ).rejects.toMatchObject({ status: 422, code: "VALIDATION_FAILED" });
});

test("upload rejects a required file missing from a multipart body", async () => {
  const body = multipartBody([{ name: "title", content: "x" }]);
  const handler = compose([upload({ field: "cover", required: true })], passthrough);
  await expect(
    handler(uploadCtx("multipart/form-data; boundary=B", body)),
  ).rejects.toMatchObject({ status: 422 });
});

test("upload lets optional requests through without a file", async () => {
  const body = multipartBody([{ name: "title", content: "x" }]);
  const res = await compose([upload({ field: "cover" })], passthrough)(
    uploadCtx("multipart/form-data; boundary=B", body),
  );
  expect(res.status).toBe(200);
  const res2 = await compose([upload({ field: "cover" })], passthrough)(
    uploadCtx("application/json", Buffer.from("{}")),
  );
  expect(res2.status).toBe(200);
});

test("upload keeps the first file when the field is repeated", async () => {
  const body = multipartBody([
    { name: "cover", filename: "a.png", contentType: "image/png", content: PNG },
    { name: "cover", filename: "b.jpg", contentType: "image/jpeg", content: JPG },
    { name: "other", filename: "o.png", contentType: "image/png", content: PNG },
  ]);
  let received: Context["files"] | undefined;
  const handler = compose([upload({ field: "cover" })], (ctx) => {
    received = ctx.files;
    return passthrough();
  });
  await handler(uploadCtx("multipart/form-data; boundary=B", body));
  expect(received?.["cover"]?.type).toBe("image/png");
  expect(received?.["other"]).toBeUndefined();
});

test("route body schema accepts repeated multipart tags and keeps their order", async () => {
  const bodySchema = object({
    title: string({ min: 1 }),
    tags: withDefault(array(string()), []),
  });
  let received: {
    body: Infer<typeof bodySchema>;
    cover: string | undefined;
  } | undefined;
  const controller: Controller<{}, Infer<typeof bodySchema>> = ({ body, files }) => {
    received = { body, cover: files["cover"]?.name };
    return passthrough();
  };
  const body = multipartBody([
    { name: "title", content: "Lisbonne" },
    { name: "tags", content: "été" },
    { name: "tags", content: "nord" },
    { name: "tags", content: "ville" },
    { name: "cover", filename: "cover.png", content: PNG },
  ]);
  Route.post("/journeys", controller, {
    upload: { field: "cover", required: false },
    body: bodySchema,
  });
  const route = Route.freeze({ defaultVersion: 1 }).routes[0];
  if (!route) throw new Error("route absente de la table");

  try {
    await compose(route.middleware, route.controller)(
      uploadCtx("multipart/form-data; boundary=B", body),
    );
    expect(received?.body).toEqual({ title: "Lisbonne", tags: ["été", "nord", "ville"] });
    expect(received?.cover).toMatch(/\.png$/);
    expect((await readFile(join(currentUploadDir(), received!.cover!))).equals(PNG)).toBe(true);
  } finally {
    if (received?.cover !== undefined) {
      await rm(join(currentUploadDir(), received.cover), { force: true });
    }
  }
});

test("route body schema rejects invalid fields before storing the cover", async () => {
  const bodySchema = object({ title: string({ min: 1 }) });
  let called = false;
  const controller: Controller<{}, Infer<typeof bodySchema>> = () => {
    called = true;
    return passthrough();
  };
  const body = multipartBody([
    { name: "title", content: "" },
    { name: "cover", filename: "cover.png", content: PNG },
  ]);
  Route.post("/journeys", controller, {
    upload: { field: "cover", required: false },
    body: bodySchema,
  });
  const route = Route.freeze({ defaultVersion: 1 }).routes[0];
  if (!route) throw new Error("route absente de la table");

  await expect(
    compose(route.middleware, route.controller)(
      uploadCtx("multipart/form-data; boundary=B", body),
    ),
  ).rejects.toMatchObject({ status: 422 });
  expect(called).toBe(false);
  expect(await readdir(currentUploadDir())).toEqual([]);
});

test("route body schema validates requests when the optional file is absent", async () => {
  const bodySchema = object({ title: string({ min: 1 }) });
  let received: Infer<typeof bodySchema> | undefined;
  const controller: Controller<{}, Infer<typeof bodySchema>> = ({ body }) => {
    received = body;
    return passthrough();
  };
  Route.post("/journeys", controller, {
    upload: { field: "cover", required: false },
    body: bodySchema,
  });
  const route = Route.freeze({ defaultVersion: 1 }).routes[0];
  if (!route) throw new Error("route absente de la table");
  const request = {
    ...uploadCtx("application/json", Buffer.from("{}")),
    body: { title: "Rome" },
  } as unknown as Context;

  await compose(route.middleware, route.controller)(request);
  expect(received).toEqual({ title: "Rome" });
});

test("route option upload wires the upload middleware at freeze", () => {
  Route.post("/journeys", () => passthrough(), {
    upload: { field: "cover", required: true },
  });
  const table = Route.freeze({ defaultVersion: 1 });
  expect(table.routes[0]?.middleware).toHaveLength(1);
});

test("upload passes through a request without content-type", async () => {
  const ctx = {
    headers: {},
    config: { uploads: uploads() },
    raw: { body: Readable.from([]) },
  } as unknown as Context;
  const res = await compose([upload({ field: "cover" })], passthrough)(ctx);
  expect(res.status).toBe(200);
});

test("upload enforces the configured size limit", async () => {
  const big = multipartBody([
    { name: "cover", filename: "c.png", contentType: "image/png", content: PNG },
  ]);
  const small = uploadCtx("multipart/form-data; boundary=B", big);
  const ctx = {
    ...small,
    config: { uploads: { ...uploads(), maxBytes: 4 } },
  } as unknown as Context;
  await expect(
    compose([upload({ field: "cover" })], passthrough)(ctx),
  ).rejects.toMatchObject({ status: 413 });
});
