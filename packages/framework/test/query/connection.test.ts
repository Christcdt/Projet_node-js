import { describe, expect, test, vi, beforeEach } from "vitest";
import { postgres } from "../../src/query/connection.js";
import { QueryError } from "../../src/query/table.js";

const mockQuery = vi.fn();
const mockEnd = vi.fn();

vi.mock("pg", () => {
  return {
    default: {
      Pool: vi.fn(function (this: any) {
        this.query = mockQuery;
        this.end = mockEnd;
      }),
    },
  };
});

describe("QB-01 : Connexion", () => {
  beforeEach(() => {
    mockQuery.mockReset();
    mockEnd.mockReset();
    mockQuery.mockResolvedValue({ rows: [] });
  });

  test("connect() initialise le pool et vérifie la connexion", async () => {
    const db = postgres();
    await db.connect("postgres://localhost:5432/test");
    expect(mockQuery).toHaveBeenCalledWith("SELECT 1");
  });

  test("connect() encapsule l'erreur du pilote (instance Error)", async () => {
    mockQuery.mockRejectedValueOnce(new Error("Connection refused"));
    const db = postgres();
    
    await expect(db.connect("postgres://localhost:5432/test")).rejects.toThrowError(
      new QueryError("Impossible de se connecter à la base de données : Connection refused")
    );
  });

  test("connect() encapsule l'erreur du pilote (non-Error)", async () => {
    mockQuery.mockRejectedValueOnce("Just a string error");
    const db = postgres();
    
    await expect(db.connect("postgres://localhost:5432/test")).rejects.toThrowError(
      new QueryError("Impossible de se connecter à la base de données : Erreur inconnue")
    );
  });

  test("executor() lève une erreur si non connecté", () => {
    const db = postgres();
    expect(() => db.executor()).toThrowError(/Base non connectée/);
  });

  test("executor() exécute une requête avec succès", async () => {
    const db = postgres();
    await db.connect("postgres://localhost:5432/test"); 
    
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 1 }] }); 
    const ex = db.executor();
    const res = await ex.query("SELECT * FROM users", [1]);
    
    expect(res.rows).toEqual([{ id: 1 }]);
    expect(mockQuery).toHaveBeenCalledWith("SELECT * FROM users", [1]);
  });

  test("executor() encapsule les erreurs SQL (instance Error)", async () => {
    const db = postgres();
    await db.connect("postgres://localhost:5432/test");
    
    mockQuery.mockRejectedValueOnce(new Error("Syntax error"));
    const ex = db.executor();
    
    await expect(ex.query("BAD SQL", [])).rejects.toThrowError(
      new QueryError("Erreur d'exécution SQL : Syntax error")
    );
  });

  // ✅ AJOUT : couvre la branche où l'erreur SQL n'est pas une instance d'Error
  test("executor() encapsule les erreurs SQL (non-Error)", async () => {
    const db = postgres();
    await db.connect("postgres://localhost:5432/test");
    
    mockQuery.mockRejectedValueOnce(42);
    const ex = db.executor();
    
    await expect(ex.query("BAD SQL", [])).rejects.toThrowError(
      new QueryError("Erreur d'exécution SQL : Erreur inconnue")
    );
  });

  test("close() ferme le pool", async () => {
    const db = postgres();
    await db.connect("postgres://localhost:5432/test");
    await db.close();
    expect(mockEnd).toHaveBeenCalled();
  });

  test("close() ne plante pas si le pool est déjà fermé", async () => {
    const db = postgres();
    await expect(db.close()).resolves.toBeUndefined();
    expect(mockEnd).not.toHaveBeenCalled();
  });
});