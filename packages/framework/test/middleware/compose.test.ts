import { describe, expect, it } from "vitest";
import { compose, json } from "../../src/index.ts";
import type { Context, Middleware } from "../../src/index.ts";

const fakeContext = (
  fields: Pick<Context, "body" | "user" | "files"> = {
    body: null,
    user: undefined,
    files: {},
  },
): Context => ({ ...fields }) as Context;

describe("compose", () => {
  it("exécute les middlewares dans l’ordre et reprend après next()", async () => {
    const log: string[] = [];
    const middleware = (name: string): Middleware => async (_ctx, next) => {
      log.push(`${name}:avant`);
      const response = await next();
      log.push(`${name}:après`);
      return response;
    };

    await compose([middleware("a"), middleware("b")], () => {
      log.push("ctrl");
      return json(null);
    })(fakeContext());

    expect(log).toEqual(["a:avant", "b:avant", "ctrl", "b:après", "a:après"]);
  });

  it("transmet un contexte enrichi sans modifier le contexte d’origine", async () => {
    const original = fakeContext({ body: { initial: true }, user: undefined, files: {} });
    const user = { id: 7, role: "user" } as const;
    const files = { avatar: { name: "avatar.png", type: "image/png", size: 12 } };
    let controllerContext: Context | undefined;

    await compose(
      [async (_ctx, next) =>
        next({ body: { updated: true }, user, files })],
      (ctx) => {
        controllerContext = ctx;
        return json(null);
      },
    )(original);

    expect(controllerContext).not.toBe(original);
    expect(controllerContext).toMatchObject({ body: { updated: true }, user, files });
    expect(original).toMatchObject({ body: { initial: true }, user: undefined, files: {} });
  });

  it("lève une erreur si next() est appelé deux fois", async () => {
    let controllerCalls = 0;
    const handler = compose(
      [async (_ctx, next) => {
        await next();
        return next();
      }],
      () => {
        controllerCalls += 1;
        return json(null);
      },
    );

    await expect(handler(fakeContext())).rejects.toThrow("next() appelé plusieurs fois");
    expect(controllerCalls).toBe(1);
  });
});
