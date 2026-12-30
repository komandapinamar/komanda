import { coreSessionService, sessionTokenFromRequest } from "./authenticated-session";
import { TenantAccessDeniedError } from "../application/session.service";
import { createVerifiedTenantContext } from "@/lib/tenant-context/types";

export async function administrativeTenantContext(
  request: Request,
  tenantId: string,
  correlationId: string,
  requiredClient?: "android",
) {
  const token = await sessionTokenFromRequest(request);
  return authorizeTenantSession(token, tenantId, correlationId, requiredClient);
}

export async function authorizeTenantSession(
  token: string | null,
  tenantId: string,
  correlationId: string,
  requiredClient?: "android",
) {
  if (!token) throw new Error("INVALID_SESSION");
  const authority = await coreSessionService().authorizeTenant(token, tenantId);
  if (requiredClient && authority.session.client !== requiredClient) {
    throw new TenantAccessDeniedError("This operation requires an Android session.");
  }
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
