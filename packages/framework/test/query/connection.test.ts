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

  test("connect() ferme le pool précédent avant une reconnexion", async () => {
    const db = postgres();
    await db.connect("postgres://localhost:5432/test");
    await db.connect("postgres://localhost:5432/test");

    expect(mockEnd).toHaveBeenCalledOnce();
    expect(mockQuery).toHaveBeenCalledTimes(2);
    await db.close();
  });

  test("connect() encapsule l'erreur du pilote (instance Error)", async () => {
    const driverError = new Error('Connection refused: relation "private_users"');
    mockQuery.mockRejectedValueOnce(driverError);
    const db = postgres();
    const error = await db.connect("postgres://localhost:5432/test").catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(QueryError);
    expect(error).toMatchObject({
      message: "Impossible de se connecter à la base de données",
      cause: driverError,
    });
    expect((error as Error).message).not.toContain("private_users");
    expect(mockEnd).toHaveBeenCalledOnce();
  });

  test("connect() encapsule l'erreur du pilote (non-Error)", async () => {
    mockQuery.mockRejectedValueOnce("Just a string error"); // Couvre la branche non-Error
    const db = postgres();
    await expect(db.connect("postgres://localhost:5432/test")).rejects.toThrowError(
      new QueryError("Impossible de se connecter à la base de données")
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
      new QueryError("Erreur d'exécution SQL")
    );
  });

  test("executor() encapsule les erreurs SQL (non-Error)", async () => {
    const db = postgres();
    await db.connect("postgres://localhost:5432/test");
    mockQuery.mockRejectedValueOnce(42); // Couvre la branche non-Error
    const ex = db.executor();
    await expect(ex.query("BAD SQL", [])).rejects.toThrowError(
      new QueryError("Erreur d'exécution SQL")
    );
  });

  test("close() ferme le pool", async () => {
    const db = postgres();
    await db.connect("postgres://localhost:5432/test");
    await db.close();
    expect(mockEnd).toHaveBeenCalled();
  });

  test("close() masque les erreurs du pilote", async () => {
    const driverError = new Error('shutdown failed: relation "private_users"');
    const db = postgres();
    await db.connect("postgres://localhost:5432/test");
    mockEnd.mockRejectedValueOnce(driverError);

    const error = await db.close().catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(QueryError);
    expect(error).toMatchObject({
      message: "Impossible de fermer la connexion à la base de données",
      cause: driverError,
    });
    expect((error as Error).message).not.toContain("private_users");
  });

  test("close() ne vide pas un pool reconnecté pendant la fermeture", async () => {
    const db = postgres();
    await db.connect("postgres://localhost:5432/test");

    let finishClose!: () => void;
    mockEnd
      .mockImplementationOnce(() => new Promise<void>((resolve) => { finishClose = resolve; }))
      .mockImplementationOnce(() => Promise.resolve());

    const closing = db.close();
    await db.connect("postgres://localhost:5432/test");
    finishClose();
    await closing;

    await db.close();
    expect(mockEnd).toHaveBeenCalledTimes(3);
  });

  test("close() ne plante pas si le pool est déjà fermé", async () => {
    const db = postgres();
    await expect(db.close()).resolves.toBeUndefined(); // Couvre la branche pool undefined
    expect(mockEnd).not.toHaveBeenCalled();
  });
});
