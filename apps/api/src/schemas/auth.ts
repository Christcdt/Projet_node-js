import { v } from "@carnet/framework";

export const PasswordSchema = v.string({ min: 10 }).refine(
  (p) => Buffer.byteLength(p, "utf8") <= 72,
  "au plus 72 octets"
);

export const RegisterSchema = v.object({
  email: v.string({ max: 254, pattern: /^[^@\s]+@[^@\s]+\.[^@\s]+$/ }),
  password: PasswordSchema,
  displayName: v.string({ min: 1, max: 60 }),
});

export const LoginSchema = v.object({
  email: v.string({ min: 1, max: 254 }),
  password: v.string({ min: 1, max: 1024 }),
});