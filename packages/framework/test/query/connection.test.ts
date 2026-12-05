import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test, vi, beforeEach } from "vitest";
import { postgres } from "../../src/query/connection.js";
import { QueryError, table } from "../../src/query/table.js";
import { object } from "../../src/validation/composites.ts";
import { int } from "../../src/validation/scalars.ts";

const journeys = table("journeys", ["id"] as const);

const mockQuery = vi.fn();
const mockEnd = vi.fn();
const mockConnect = vi.fn();
const mockClientQuery = vi.fn();
const mockRelease = vi.fn();

vi.mock("pg", () => {
  return {
    default: {
      Pool: vi.fn(function (this: any) {
        this.query = mockQuery;
        this.end = mockEnd;
        this.connect = mockConnect;
      }),
    },
  };
});

describe("QB-01 : Connexion", () => {
  beforeEach(() => {
    mockQuery.mockReset();
    mockEnd.mockReset();
    mockConnect.mockReset();
    mockClientQuery.mockReset();
    mockRelease.mockReset();

    mockQuery.mockResolvedValue({ rows: [] });
    mockEnd.mockResolvedValue(undefined);
    mockClientQuery.mockResolvedValue({ rows: [] });
    mockConnect.mockResolvedValue({
      query: mockClientQuery,
      release: mockRelease,
    });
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

  test("connect() conserve l'erreur originale même si end() échoue (catch imbriqué)", async () => {
    const driverError = new Error("SELECT failed");
    mockQuery.mockRejectedValueOnce(driverError);
    mockEnd.mockRejectedValueOnce(new Error("end failed")); // Couvre le catch imbriqué
    const db = postgres();
    const error = await db.connect("postgres://localhost:5432/test").catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(QueryError);
    expect(error).toMatchObject({
      message: "Impossible de se connecter à la base de données",
      cause: driverError,
    });
  });

  test("executor() lève une erreur si non connecté", () => {
    const db = postgres();
    expect(() => db.executor()).toThrowError(/Base non connectée/);
  });

  test("un builder lié lève une erreur si la base n'est pas connectée", async () => {
    const db = postgres();
    await expect(
      db.from(journeys).select("id").execute(object({ id: int() }))
    ).rejects.toThrowError(/Base non connectée/);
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

  test("la base expose des builders liés avec execute(schéma)", async () => {
    const db = postgres();
    await db.connect("postgres://localhost:5432/test");
    mockQuery.mockResolvedValueOnce({ rows: [{ id: "1" }] });

    const rows: { id: number }[] = await db
      .from(journeys)
      .select("id")
      .execute(object({ id: int({ coerce: true }) }));

    expect(rows).toEqual([{ id: 1 }]);
    expect(mockQuery).toHaveBeenLastCalledWith('SELECT "id" FROM "journeys"', []);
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

  test("transaction() lève une erreur si non connecté", async () => {
    const db = postgres();
    await expect(db.transaction(async () => {})).rejects.toThrowError(/Base non connectée/);
  });

  test("transaction() exécute le travail, commit et libère le client", async () => {
    const db = postgres();
    await db.connect("postgres://localhost:5432/test");

    const result = await db.transaction(async (tx) => {
      const r = await tx.query("INSERT INTO users VALUES ($1)", [1]);
      return r.rows.length;
    });

    expect(result).toBe(0);
    expect(mockConnect).toHaveBeenCalledOnce();

    const sqls = mockClientQuery.mock.calls.map((c) => c[0]);
    expect(sqls).toContain("BEGIN");
    expect(sqls).toContain("INSERT INTO users VALUES ($1)");
    expect(sqls).toContain("COMMIT");
    expect(sqls).not.toContain("ROLLBACK");

    expect(mockRelease).toHaveBeenCalledTimes(1);
    expect(mockRelease.mock.calls[0]![0]).not.toBe(true);
  });

  test("transaction() rollback et libère le client en cas d'erreur du travail", async () => {
    const db = postgres();
    await db.connect("postgres://localhost:5432/test");

    mockClientQuery.mockImplementation(async (sql: string) => {
      if (sql.startsWith("INSERT")) throw new Error("boom");
      return { rows: [] };
    });

    await expect(
      db.transaction(async (tx) => {
        await tx.query("INSERT INTO users VALUES ($1)", [1]);
      })
    ).rejects.toThrow();

    const sqls = mockClientQuery.mock.calls.map((c) => c[0]);
    expect(sqls).toContain("BEGIN");
    expect(sqls).toContain("ROLLBACK");
    expect(sqls).not.toContain("COMMIT");

    // Le client est libéré (avec destroy=true en cas d'erreur, selon transaction.ts)
    expect(mockRelease).toHaveBeenCalledTimes(1);
  });

  test("migrate() utilise les requêtes du pool et une transaction dédiée", async () => {
    const directory = await mkdtemp(join(tmpdir(), "carnet-connection-migrations-"));
    await writeFile(join(directory, "0001-first.sql"), "SELECT 'first'");
    const db = postgres();

    try {
      await db.connect("postgres://localhost:5432/test");
      await expect(db.migrate(directory)).resolves.toEqual(["0001-first.sql"]);
      expect(mockQuery.mock.calls.map(([sql]) => sql)).toContain(
        "CREATE TABLE IF NOT EXISTS schema_migrations (\n      name text PRIMARY KEY,\n      applied_at timestamptz NOT NULL DEFAULT now()\n    )",
      );
      expect(mockClientQuery.mock.calls.map(([sql]) => sql)).toEqual([
        "BEGIN",
        "SELECT 'first'",
        "INSERT INTO schema_migrations (name) VALUES ($1)",
        "COMMIT",
      ]);
    } finally {
      await db.close();
      await rm(directory, { recursive: true, force: true });
    }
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
