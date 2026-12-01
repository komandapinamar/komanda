import "server-only";

import { cache } from "react";
import { SessionService } from "@/features/identity/application/session.service";
import { DatabaseSessionRepository } from "@/features/identity/infrastructure/session.repository";

// React clears these entries between server requests. API handlers still
// authorize independently, and a navigation never reuses an old membership.
class AdminRenderSession extends SessionService {
  override resolve = cache((token: string) => super.resolve(token));

  override authorizeTenant = cache((token: string, tenantId: string) =>
    super.authorizeTenant(token, tenantId),
  );
}

export const adminRenderSession = new AdminRenderSession(
  new DatabaseSessionRepository(),
  async () => false,
);
