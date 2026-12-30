import { SessionService } from "@/features/identity/application/session.service";
import { DatabaseSessionRepository } from "@/features/identity/infrastructure/session.repository";
import {
  bearerToken,
  SESSION_COOKIE_NAME,
} from "@/features/identity/web/session-cookie";

export async function sessionTokenFromRequest(request: Request) {
  const token = bearerToken(request);
  if (token) return token;
  const { cookies } = await import("next/headers");
  return (await cookies()).get(SESSION_COOKIE_NAME)?.value ?? null;
}

export function coreSessionService() {
  return new SessionService(new DatabaseSessionRepository(), async () => false);
}
