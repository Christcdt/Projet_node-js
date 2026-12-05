import { describe, it, expect } from "vitest";
import { hashPassword, verifyPassword } from "../../src/auth/password.ts";

describe("SEC-01 — Hachage des mots de passe", () => {
  // On utilise le coût minimum (4) pour que les tests soient rapides
  const cost = 4;
  const plain = "super-mot-de-passe";

  it("hache et vérifie un mot de passe valide", async () => {
    const hash = await hashPassword(plain, cost);
    
    // Le hash ne doit pas être le mot de passe en clair
    expect(hash).not.toBe(plain);
    
    // La vérification doit réussir avec le bon mot de passe
    const isValid = await verifyPassword(plain, hash);
    expect(isValid).toBe(true);
  });

  it("rejette un mauvais mot de passe", async () => {
    const hash = await hashPassword(plain, cost);
    const isValid = await verifyPassword("mauvais-mot-de-passe", hash);
    expect(isValid).toBe(false);
  });

  it("génère un sel différent à chaque hachage (deux hashs différents pour le même mot de passe)", async () => {
    const hash1 = await hashPassword(plain, cost);
    const hash2 = await hashPassword(plain, cost);
    
    expect(hash1).not.toBe(hash2);
    
    // Mais les deux doivent être valides
    expect(await verifyPassword(plain, hash1)).toBe(true);
    expect(await verifyPassword(plain, hash2)).toBe(true);
  });

  it("rejette un mot de passe de plus de 72 octets", async () => {
    const longPwd = "a".repeat(73); // 73 octets
    
    await expect(hashPassword(longPwd, cost)).rejects.toThrow();
  });

  it("refuse une vérification de plus de 72 octets", async () => {
    const acceptedPwd = "a".repeat(72);
    const hash = await hashPassword(acceptedPwd, cost);

    await expect(verifyPassword(`${acceptedPwd}x`, hash)).resolves.toBe(false);
  });
});
