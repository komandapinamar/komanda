import { readFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import { POST as createFromItems } from "@/app/api/v1/tenants/[tenantId]/orders/from-items/route";
import { withTenantTransaction } from "@/db/tenant-transaction";

vi.mock("@/features/identity/web/tenant-authority", () => ({
  administrativeTenantContext: async (_request: Request, tenantId: string) => ({ tenantId }),
}));
vi.mock("@/db/tenant-transaction", () => ({ withTenantTransaction: vi.fn() }));

describe("orders producer contract", () => {
  it.each(["posnet", "mercadopago"])("rejects %s on manual orders before opening a transaction", async (tender) => {
    const tenantId = "11111111-1111-4111-8111-111111111111";
    const request = new Request(`https://komanda.test/api/v1/tenants/${tenantId}/orders/from-items`, {
      method: "POST",
      headers: { "Idempotency-Key": "22222222-2222-4222-8222-222222222222", "Content-Type": "application/json" },
      body: JSON.stringify({
        items: [{ catalogItemId: "33333333-3333-4333-8333-333333333333", quantity: 1 }],
        tender,
        paymentStatus: "paid",
      }),
    });
    const response = await createFromItems(request, { params: Promise.resolve({ tenantId }) });
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "VALIDATION_FAILED" });
    expect(withTenantTransaction).not.toHaveBeenCalled();
  });

  it("has implemented route adapters for every order contract operation", async () => {
    const routeSources = await Promise.all([
      readFile("app/api/v1/tenants/[tenantId]/orders/route.ts", "utf8"),
      readFile("app/api/v1/tenants/[tenantId]/orders/[orderId]/route.ts", "utf8"),
      readFile("app/api/v1/tenants/[tenantId]/orders/events/route.ts", "utf8"),
    ]);

    expect(routeSources[0]).toContain("CreateOrderService");
    expect(routeSources[0]).toContain("OrderQueryService");
    expect(routeSources[1]).toContain("TransitionOrderService");
    expect(routeSources[2]).toContain("last-event-id");
  });
});
