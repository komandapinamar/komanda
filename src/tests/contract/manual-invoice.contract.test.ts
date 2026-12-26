import { describe, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/v1/tenants/[tenantId]/orders/[orderId]/invoice/route";
import { manualInvoice } from "@/features/billing/application/manual-invoice.service";

vi.mock("@/features/billing/application/manual-invoice.service", () => ({
  manualInvoice: vi.fn().mockResolvedValue({ status: "ready" }),
}));
vi.mock("@/features/identity/web/tenant-authority", () => ({
  administrativeTenantContext: async (_request: Request, tenantId: string) => ({ tenantId }),
}));

const tenantId = "10000000-0000-4000-8000-000000000001";
const orderId = "20000000-0000-4000-8000-000000000002";
const ctx = { params: Promise.resolve({ tenantId, orderId }) };
const headers = { Authorization: "Bearer local-test" };
const url = `https://komanda.test/api/v1/tenants/${tenantId}/orders/${orderId}/invoice`;
const confirmation = {
  confirmed: true, invoiceType: "C", docType: "FINAL", expectedTotal: "99.00",
  expectedIssuerCuit: "20111111112", expectedStatus: "ready", environment: "dev",
};

describe("POS invoice contract", () => {
  it("previews with GET, only submits the exact confirmation on POST", async () => {
    const response = await GET(new Request(url, { headers }), ctx);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(manualInvoice).toHaveBeenCalledWith({ tenantId }, orderId, undefined);
    await POST(new Request(url, { headers, method: "POST", body: JSON.stringify(confirmation) }), ctx);
    expect(manualInvoice).toHaveBeenLastCalledWith({ tenantId }, orderId, confirmation);
  });

  it("requires a POS bearer session and valid IDs", async () => {
    expect((await GET(new Request(url), ctx)).status).toBe(401);
    expect((await POST(new Request(url, { method: "POST" }), ctx)).status).toBe(401);
    expect((await GET(new Request(url, { headers }), { params: Promise.resolve({ tenantId: "demo", orderId }) })).status).toBe(404);
    expect(manualInvoice).not.toHaveBeenCalled();
  });

  it.each([{}, { confirmed: false }, { invoiceType: "B" }, { docType: "CUIT" }, { orderIds: [orderId] },
    { total: "1.00" }, { expectedStatus: "approved" }, { issuerCuit: "20111111112" }])("rejects %o", async change => {
    const body = Object.keys(change).length ? { ...confirmation, ...change } : {};
    const response = await POST(new Request(url, { headers, method: "POST", body: JSON.stringify(body) }), ctx);
    expect(response.status).toBe(422);
    expect(manualInvoice).not.toHaveBeenCalled();
  });
});
