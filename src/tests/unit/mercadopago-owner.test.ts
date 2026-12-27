import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createVerifiedTenantContext } from "@/lib/tenant-context/types";
import { administrativeTenantContext } from "@/features/identity/web/tenant-authority";
import { POST } from "@/app/api/v1/tenants/[tenantId]/integrations/mercadopago/route";
import { MercadoPagoIntegrationPanel } from "@/features/payments/web/MercadoPagoIntegrationPanel";
import { MercadoPagoIntegrationService } from "@/features/payments/application/integration.service";
import { ownerCredential } from "@/features/payments/infrastructure/mercadopago-owner";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/features/identity/web/tenant-authority", () => ({ administrativeTenantContext: vi.fn() }));
vi.mock("@/db/tenant-transaction", () => ({
  withTenantTransaction: vi.fn((_ctx, callback) => callback({})),
}));

const tenantId = "10000000-0000-4000-8000-000000000001";
const otherTenant = "10000000-0000-4000-8000-000000000002";
const token = "app-private-fixture";
const provider = vi.fn();
function context(id = tenantId, role: "owner" | "admin" = "owner") {
  return createVerifiedTenantContext({
    source: "administrative", tenantId: id, correlationId: "owner-connect",
    actor: { kind: "user", membershipId: "membership", userId: "user", role },
  });
}
function connect(actor = context(), version = "1") {
  vi.mocked(administrativeTenantContext).mockResolvedValueOnce(actor);
  const path = `/api/v1/tenants/${actor.tenantId}/integrations/mercadopago`;
  return POST(new Request("https://example.test" + path, {
    method: "POST", headers: version ? { "If-Match": version } : {},
    body: JSON.stringify({ accessToken: "untrusted", tenantId }),
  }), { params: Promise.resolve({ tenantId: actor.tenantId }) });
}

beforeEach(() => {
  vi.stubEnv("MERCADOPAGO_OWNER_TENANT_ID", tenantId);
  vi.stubEnv("MERCADOPAGO_OWNER_SELLER_ID", "12345678");
  vi.stubEnv("MERCADOPAGO_OWNER_ACCESS_TOKEN", token);
  vi.stubEnv("MERCADOPAGO_CLIENT_ID", "app");
  vi.stubEnv("MERCADOPAGO_CLIENT_SECRET", "client-fixture");
  vi.stubGlobal("fetch", provider);
});

describe("Mercado Pago owner connection", () => {
  it("rejects other tenants, admins and unversioned requests before contacting the provider", async () => {
    expect((await connect(context(otherTenant))).status).toBe(404);
    expect((await connect(context(tenantId, "admin"))).status).toBe(404);
    expect((await connect(context(), "")).status).toBe(422);
    vi.stubEnv("MERCADOPAGO_OWNER_ACCESS_TOKEN", "");
    expect((await connect()).status).toBe(404);
    expect(provider).not.toHaveBeenCalled();
  });

  it.each([
    [200, { id: 87654321 }],
    [200, { id: "12345678", tags: ["test_user"] }],
    [401, { message: token }],
    [403, {}],
  ])("refuses invalid seller verification (%s) without exposing credentials", async (status, body) => {
    vi.stubEnv("KOMANDA_ENV", "prod");
    provider.mockResolvedValueOnce(Response.json(body, { status }));
    const response = await connect();
    expect(provider).toHaveBeenCalledWith("https://api.mercadopago.com/users/me", expect.objectContaining({
      headers: { Authorization: "Bearer " + token }, method: "GET", redirect: "error",
    }));
    expect(response.status).toBe(422);
    const problem = await response.json();
    expect(problem.code).toBe("MERCADO_PAGO_OWNER_INVALID");
    expect(JSON.stringify(problem)).not.toContain(token);
  });

  it("rejects production test credentials and never treats a slug as a tenant ID", () => {
    vi.stubEnv("KOMANDA_ENV", "prod");
    vi.stubEnv("MERCADOPAGO_OWNER_ACCESS_TOKEN", "TEST-123");
    expect(ownerCredential(tenantId)).toBeNull();
    vi.stubEnv("MERCADOPAGO_OWNER_ACCESS_TOKEN", token);
    vi.stubEnv("MERCADOPAGO_OWNER_TENANT_ID", "example");
    expect(ownerCredential("example")).toBeNull();
  });

  it("keeps the original OAuth button for other merchants and shows a masked owner option", () => {
    const render = (ownerAccountHint?: string) => renderToStaticMarkup(createElement(
      MercadoPagoIntegrationPanel,
      { tenantId, initialStatus: {
        status: "pending", provider: "mercadopago", version: 1, scopes: [],
        sellerAccountHint: null, expiresAt: null, lastVerifiedAt: null, ownerAccountHint,
      } },
    ));
    expect(render()).toContain("Conectar Mercado Pago");
    expect(render()).not.toContain("cuenta de la aplicación");
    const ownerHtml = render("...5678");
    expect(ownerHtml).toContain("Conectar cuenta de la aplicación");
    expect(ownerHtml).toContain("Conectar otra cuenta");
    expect(ownerHtml).toContain("5678");
    expect(ownerHtml).not.toContain(token);
    expect(ownerHtml).not.toContain("12345678");
  });

  it("continues to issue an OAuth redirect without including the owner credential", () => {
    vi.stubEnv("APP_ENCRYPTION_KEY_BASE64", Buffer.alloc(32, 4).toString("base64"));
    vi.stubEnv("APP_ENCRYPTION_KEY_VERSION", "1");
    const { authorizationUrl } = new MercadoPagoIntegrationService().startOAuth(context(otherTenant));
    expect(new URL(authorizationUrl).searchParams.get("response_type")).toBe("code");
    expect(authorizationUrl).not.toContain(token);
    expect(provider).not.toHaveBeenCalled();
  });
});
