import { describe, expect, it, vi } from "vitest";
import { PATCH } from "@/app/api/v1/tenants/[tenantId]/analytics/route";
import { administrativeTenantContext } from "@/features/identity/web/tenant-authority";
import { createVerifiedTenantContext } from "@/lib/tenant-context/types";
import { setAnalyticsPaused } from "@/features/analytics/infrastructure/analytics-collection";

vi.mock("@/features/identity/web/tenant-authority", () => ({
  administrativeTenantContext: vi.fn(),
}));
vi.mock("@/db/tenant-transaction", () => ({
  withTenantTransaction: vi.fn((_context, callback) => callback({})),
}));
vi.mock("@/features/analytics/infrastructure/analytics-collection", () => ({
  setAnalyticsPaused: vi.fn(),
}));

const tenantId = "11111111-1111-4000-8000-111111111111";
async function patch(role: "owner" | "admin" | "employee", body: unknown) {
  vi.mocked(administrativeTenantContext).mockResolvedValueOnce(
    createVerifiedTenantContext({
      tenantId, correlationId: "test", source: "administrative",
      actor: { kind: "user", userId: "user", membershipId: "member", role },
    }),
  );
  return PATCH(new Request(`https://kda.ar/api/v1/tenants/${tenantId}/analytics`, {
    method: "PATCH",
    body: JSON.stringify(body),
  }), { params: Promise.resolve({ tenantId }) });
}

describe("analytics pause", () => {
  it.each([true, false])("lets the owner set paused to %s", async (paused) => {
    vi.mocked(setAnalyticsPaused).mockResolvedValueOnce({ analyticsPaused: paused, mpAnalyticsPaused: paused });
    const response = await patch("owner", { paused });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ analyticsPaused: paused, mpAnalyticsPaused: paused });
    expect(setAnalyticsPaused).toHaveBeenCalledWith({}, tenantId, paused);
  });

  it.each(["admin", "employee"] as const)("denies %s before writing", async (role) => {
    expect((await patch(role, { paused: true })).status).toBe(403);
    expect(setAnalyticsPaused).not.toHaveBeenCalled();
  });

  it("rejects non-booleans and tenant overrides", async () => {
    expect((await patch("owner", { paused: "false" })).status).toBe(422);
    expect((await patch("owner", { paused: false, tenantId: "other" })).status).toBe(422);
    expect(setAnalyticsPaused).not.toHaveBeenCalled();
  });
});
