import type { Context, Controller, HttpResponse } from "../http/types.ts";

export type ContextPatch = Partial<Pick<Context, "body" | "user" | "files">>;

export type Next = (patch?: ContextPatch) => Promise<HttpResponse>;

export type Middleware = ((
  ctx: Context,
  next: Next,
) => HttpResponse | Promise<HttpResponse>) & Readonly<{
  dispose?: () => void;
}>;

export const compose = (
  stack: readonly Middleware[],
  controller: Controller,
) => {
  return (initial: Context): Promise<HttpResponse> => {
    let last = -1;

    const run = async (index: number, ctx: Context): Promise<HttpResponse> => {
      if (index <= last) throw new Error("next() appelé plusieurs fois");
      last = index;

      const middleware = stack[index];
      if (!middleware) return controller(ctx);

      return middleware(ctx, (patch) =>
        run(index + 1, patch ? { ...ctx, ...patch } : ctx),
      );
    };

    return run(0, initial);
  };
};
