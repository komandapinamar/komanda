import type { LiveMembership } from "@/features/identity/application/session.service";
import { backofficePath } from "@/features/tenancy/web/backoffice-path";

export function getBackofficeEntry(
  memberships: readonly LiveMembership[],
): string {
  const owner =
    memberships.find(
      (store) => store.role === "owner" && store.tenantStatus === "active",
    ) ?? memberships.find((store) => store.role === "owner");
  if (owner) return backofficePath(owner.tenantSlug);
  return memberships.length ? "/admin/select-business" : "/register";
}
