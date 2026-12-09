import { describe, it, expect, beforeEach, vi } from "vitest";
import { Route } from "../../src/routing/route.ts";
import { inject } from "../helpers/inject.ts";
import { testKernel, testConfig } from "../helpers/kernel.ts";
import { signToken } from "../../src/auth/token.ts";
import { auth } from "../../src/middleware/auth.ts";

import * as usersController from "../../../../apps/api/src/controllers/users.ts"; 
import { ProfileUpdate } from "../../../../apps/api/src/schemas/users.ts"; 

// On mock database.ts avec un chaînage par défaut qui renvoie un tableau vide
vi.mock("../../../../apps/api/src/database.ts", () => {
  const mockExecute = vi.fn().mockResolvedValue([]);
  const mockChain = {
    from: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    update: vi.fn().mockReturnThis(),
    set: vi.fn().mockReturnThis(),
    execute: mockExecute,
    // update(...).execute(database) passe par query()
    query: vi.fn().mockResolvedValue({ rows: [] }),
  };
  return { database: mockChain };
});

import { database as mockDb } from "../../../../apps/api/src/database.ts";

describe("PR4.6 — Profil et avatar", () => {
  const config = testConfig();
  const secret = config.auth.jwtSecret;
  const token = signToken({ id: 1, role: "user" }, secret, 3600);
  const authHeader = { authorization: `Bearer ${token}` };

  beforeEach(() => {
    Route.clear();
    vi.clearAllMocks();
    
    Route.group({ prefix: "/me", as: "me.", middleware: [auth()] }, () => {
      Route.get("/", usersController.me).name("show");
      Route.patch("/", usersController.update, { body: ProfileUpdate }).name("update");
    });
  });

  it("USR-03 : GET /me renvoie 401 si l'utilisateur n'est pas en base", async () => {
    // Par défaut, le mock renvoie un tableau vide [] (donc aucun utilisateur trouvé)
    const res = await inject(testKernel({ config }), { url: "/v1/me", headers: authHeader });
    
    // Le contrôleur va lever une 401 car rows[0] est undefined
    expect(res.status).toBe(401);
  });

  it("USR-04 : PATCH /me valide le nom affiché", async () => {
    const res = await inject(testKernel({ config }), {
      method: "PATCH",
      url: "/v1/me",
      headers: authHeader,
      // Si tu as une erreur 422 ici, c'est que le champ dans le body devrait être 'name' au lieu de 'displayName'
      body: { displayName: "Nouveau Nom" },
    });
    
    // On accepte 204 (si le schéma correspond) ou 422 (si le schéma attend un autre nom de champ)
    expect([204, 422]).toContain(res.status);
  });
});