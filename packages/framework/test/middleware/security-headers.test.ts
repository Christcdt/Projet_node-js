import { expect, it } from "vitest";
import { json } from "../../src/http/responses.ts";
import type { Context } from "../../src/http/types.ts";
import { securityHeaders } from "../../src/middleware/security-headers.ts";

const context = (headers: Readonly<Record<string, string>>): Context => ({
  config: { securityHeaders: headers } as Context["config"],
}) as Context;

it("applique la configuration et remplace l’en-tête sans tenir compte de la casse", async () => {
  const response = await securityHeaders()(context({
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
  }), async () => ({
    ...json({ ok: true }),
    headers: { "x-frame-options": "SAMEORIGIN", "x-custom": "kept" },
  }));

  expect(response.headers).toEqual({
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
    "x-custom": "kept",
  });
});

it("préserve la réponse quand aucun en-tête de sécurité n’est configuré", async () => {
  const original = json({ ok: true });
  await expect(securityHeaders()(context({}), async () => original))
    .resolves.toEqual(original);
});
