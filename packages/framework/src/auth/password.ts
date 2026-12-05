import bcrypt from "bcryptjs";

export async function hashPassword(plain: string, cost: number): Promise<string> {
  if (Buffer.byteLength(plain, "utf8") > 72) {
    throw new Error("Le mot de passe dépasse la limite de 72 octets");
  }
  return bcrypt.hash(plain, cost);
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  if (Buffer.byteLength(plain, "utf8") > 72) {
    return false;
  }
  return bcrypt.compare(plain, hash);
}
