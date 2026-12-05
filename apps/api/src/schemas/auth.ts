import { v } from "@carnet/framework";


export const PasswordSchema = v.string({ min: 10 }).refine(
  (p) => Buffer.byteLength(p, "utf8") <= 72,
  "au plus 72 octets"
);

export const RegisterSchema = v.object({
  email: v.string({ pattern: /^[^@\s]+@[^@\s]+\.[^@\s]+$/ }),
  name: v.string({ min: 1, max: 50 }),
  password: PasswordSchema,
});