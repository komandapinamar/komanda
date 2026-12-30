import { z } from "zod";

export const usernameSchema = z.string().trim()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{2,31}$/, "Ingresá un nombre de usuario válido.")
  .toLowerCase();

const email = z.string().trim().pipe(z.email().max(320));
const password = z.string().min(8).max(128);

export const webLoginSchema = z.union([
  z.strictObject({ username: usernameSchema, password }),
  z.strictObject({ email, password, linkGoogle: z.literal(true).optional() }),
]);

// Released POS and Kiosk clients always send their login in the email field.
export function operatorLoginSchema(minPasswordLength: number) {
  const password = z.string().min(minPasswordLength).max(128);
  return z.union([
    z.strictObject({ username: usernameSchema, password }),
    z.strictObject({ email: z.union([email, usernameSchema]), password }),
  ]);
}
