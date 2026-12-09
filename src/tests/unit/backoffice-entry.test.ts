import { describe, expect, it } from "vitest";
import type { LiveMembership } from "@/features/identity/application/session.service";
import { getBackofficeEntry } from "@/features/identity/web/backoffice-entry";

function membership(
  tenantId: string,
  role: LiveMembership["role"],
  tenantStatus: LiveMembership["tenantStatus"] = "active",
): LiveMembership {
  return {
    id: tenantId,
    tenantId: `id-${tenantId}`,
    role,
    status: "active",
    tenantStatus,
    tenantName: tenantId,
    tenantSlug: tenantId,
  };
}

describe("Backoffice entry", () => {
  it("takes owners directly home and prefers an active business they own", () => {
    expect(
      getBackofficeEntry([
        membership("employee-shop", "employee"),
        membership("new-shop", "owner", "onboarding"),
        membership("active-shop", "owner"),
      ]),
    ).toBe("/admin/businesses/active-shop");
    expect(
      getBackofficeEntry([membership("new-shop", "owner", "onboarding")]),
    ).toBe("/admin/businesses/new-shop");
  });

  it("preserves the entry flow for employees and accounts without a business", () => {
    expect(getBackofficeEntry([membership("shop", "employee")])).toBe(
      "/admin/select-business",
    );
    expect(getBackofficeEntry([])).toBe("/register");
  });
});
