import type { LiveMembership } from "@/features/identity/application/session.service";

export function getBackofficeEntry(
  memberships: readonly LiveMembership[],
): string {
  const owner =
    memberships.find(
      (store) => store.role === "owner" && store.tenantStatus === "active",
    ) ?? memberships.find((store) => store.role === "owner");
  if (owner) return `/admin/${owner.tenantId}`;
  return memberships.length ? "/admin/select-business" : "/register";
}
