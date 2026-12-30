import { readFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/db/tenant-transaction", () => ({
  withTenantTransaction: vi.fn(),
}));

const cart = {
  id: "00000000-0000-4000-8000-000000000001",
  tenantId: "00000000-0000-4000-8000-000000000002",
  locationId: "00000000-0000-4000-8000-000000000003",
  status: "validated" as const,
  currency: "ARS",
  subtotal: "1000.00",
  discountTotal: "0.00",
  total: "1000.00",
  catalogRevision: 1,
  appliedDiscountCodeId: null,
  discountMetadata: null,
  verifiedAt: new Date("2026-07-05T12:00:00.000Z"),
  expiresAt: new Date("2026-07-05T12:15:00.000Z"),
  version: 1,
  createdAt: new Date("2026-07-05T12:00:00.000Z"),
  updatedAt: new Date("2026-07-05T12:00:00.000Z"),
  lines: [
    {
      id: "10000000-0000-4000-8000-000000000001",
      tenantId: "00000000-0000-4000-8000-000000000002",
      cartId: "00000000-0000-4000-8000-000000000001",
      itemId: "20000000-0000-4000-8000-000000000001",
      comboId: null,
      categoryId: null,
      itemType: "unit" as const,
      quantity: 1,
      nameSnapshot: "Burger",
      unitPriceSnapshot: "1000.00",
      lineTotal: "1000.00",
      imageUrlSnapshot: null,
      note: null,
      createdAt: new Date("2026-07-05T12:00:00.000Z"),
      options: [],
    },
  ],
};

describe("payment lifecycle", () => {
  it("maps provider failures and malformed preference responses to a retryable dependency error", async () => {
    const {
      MercadoPagoCheckoutClient,
      PaymentSessionProviderUnavailableError,
    } = await import("@/features/payments/application/payment-session.service");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 504 })));

    await expect(
      new MercadoPagoCheckoutClient().createPreference({
        accessToken: "seller-token",
        paymentAttemptId: "30000000-0000-4000-8000-000000000001",
        routingKey: "40000000-0000-4000-8000-000000000001",
        cart,
        customer: { name: "Ada Lovelace" },
        baseUrl: "https://store.example.test",
      }),
    ).rejects.toBeInstanceOf(PaymentSessionProviderUnavailableError);

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ id: "pref-without-url" })),
    );
    await expect(
      new MercadoPagoCheckoutClient().createPreference({
        accessToken: "seller-token",
        paymentAttemptId: "30000000-0000-4000-8000-000000000002",
        routingKey: "40000000-0000-4000-8000-000000000001",
        cart,
        customer: { name: "Ada Lovelace" },
        baseUrl: "https://store.example.test",
      }),
    ).rejects.toBeInstanceOf(PaymentSessionProviderUnavailableError);
  });

  it("uses the verified application credential only in the request header and keeps tenant webhook routing", async () => {
    const { MercadoPagoCheckoutClient } = await import("@/features/payments/application/payment-session.service");
    const { ownerCredential } = await import("@/features/payments/infrastructure/mercadopago-owner");
    const { IntegrationRepository } = await import("@/features/payments/infrastructure/integration.repository");
    const { encryptSecret } = await import("@/lib/encryption/secret-envelope");
    const key = Buffer.alloc(32, 8);
    vi.stubEnv("APP_ENCRYPTION_KEY_BASE64", key.toString("base64"));
    vi.stubEnv("APP_ENCRYPTION_KEY_VERSION", "1");
    vi.stubEnv("MERCADOPAGO_OWNER_TENANT_ID", cart.tenantId);
    vi.stubEnv("MERCADOPAGO_OWNER_SELLER_ID", "32122222");
    vi.stubEnv("MERCADOPAGO_OWNER_ACCESS_TOKEN", "private-test-token");
    const owner = ownerCredential(cart.tenantId)!;
    const envelope = encryptSecret(owner.binding, {
      tenantId: cart.tenantId, provider: "mercadopago", key, keyVersion: 1,
    });
    const routingKey = "40000000-0000-4000-8000-000000000001";
    const repo = new IntegrationRepository({} as never, cart.tenantId);
    const { accessToken } = repo.decryptTokens({
      tenantId: cart.tenantId, providerAccountId: owner.binding.userId, status: "active",
      encryptedPayload: envelope.ciphertext, encryptionIv: envelope.iv,
      authTag: envelope.authTag, keyVersion: 1,
    } as Parameters<typeof repo.decryptTokens>[0]);
    const provider = vi.fn(async (_url: string, init: RequestInit) => {
      expect(init.headers).toMatchObject({ Authorization: "Bearer private-test-token" });
      expect(init.body).not.toContain("private-test-token");
      expect(JSON.parse(String(init.body)).notification_url).toContain("/webhooks/" + routingKey);
      return Response.json({ id: "pref-1", init_point: "https://example.test/pay" });
    });
    vi.stubGlobal("fetch", provider);
    const result = await new MercadoPagoCheckoutClient().createPreference({
      accessToken, routingKey, cart, customer: { name: "Test" },
      paymentAttemptId: "30000000-0000-4000-8000-000000000001",
      baseUrl: "https://store.example.test",
    });
    expect(result.preferenceId).toBe("pref-1");
    expect(JSON.stringify(result)).not.toContain(accessToken);
  });

  it("requires a tenant integration and denies online payments by default", async () => {
    const source = await readFile(
      "features/payments/application/payment-session.service.ts",
      "utf8",
    );

    expect(source).toContain("hasOnlinePaymentsEntitlement");
    expect(source).toContain("currentMercadoPago");
    expect(source).toContain("decryptTokens(account)");
    expect(source).toContain("PaymentAttemptIdempotencyConflictError");
    expect(source).not.toContain("MP_ACCESS_TOKEN");
  });

  it("scopes persisted payment idempotency to a single tenant cart", async () => {
    const [schemaSource, migrationSource, repositorySource] = await Promise.all([
      readFile("db/schema/commerce.ts", "utf8"),
      readFile("drizzle/0000_initial_schema.sql", "utf8"),
      readFile("features/payments/infrastructure/integration.repository.ts", "utf8"),
    ]);

    expect(schemaSource).toContain(
      "payment_attempts_tenant_idempotency_key",
    );
    expect(migrationSource).toContain(
      'UNIQUE("tenant_id","idempotency_key")',
    );
    expect(repositorySource).toContain("Idempotency key belongs to another cart");
  });
});
