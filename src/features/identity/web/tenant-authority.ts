import { coreSessionService, sessionTokenFromRequest } from "./authenticated-session";
import { createVerifiedTenantContext } from "@/lib/tenant-context/types";

export async function administrativeTenantContext(
  request: Request,
  tenantId: string,
  correlationId: string,
) {
  const token = await sessionTokenFromRequest(request);
  return authorizeTenantSession(token, tenantId, correlationId);
}

export async function authorizeTenantSession(
  token: string | null,
  tenantId: string,
  correlationId: string,
) {
  if (!token) throw new Error("INVALID_SESSION");
  const authority = await coreSessionService().authorizeTenant(token, tenantId);
  return createVerifiedTenantContext({
    tenantId,
    tenantPreset: authority.membership.tenantPreset,
    correlationId,
    source: "administrative",
    actor: {
      kind: "user",
      userId: authority.session.userId,
      membershipId: authority.membership.id,
      role: authority.membership.role,
    },
  });
}
