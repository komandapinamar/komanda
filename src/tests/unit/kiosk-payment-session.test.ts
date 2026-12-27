import { describe, expect, it, vi, beforeEach } from "vitest";
import { withTenantTransaction } from "@/db/tenant-transaction";
import {
  createKioskPaymentSessionSchema,
  kioskDiscountPreviewSchema,
  type KioskPaymentSessionResponse,
} from "@/features/payments/domain/kiosk-payment.schemas";
import {
  kioskPaymentErrorResponse,
  PaymentGatewayNotConfiguredError,
  KioskPaymentItemUnavailableError,
} from "@/features/payments/web/kiosk-payment-http";
import { KioskPaymentService } from "@/features/payments/application/kiosk-payment.service";
import { createVerifiedTenantContext, type TenantContext } from "@/lib/tenant-context/types";

const reconcile = vi.hoisted(() => vi.fn());
vi.mock("@/features/payments/application/mercadopago-webhook.service", () => ({
  reconcileKioskPayment: reconcile,
}));

// Mock db and transaction
vi.mock("@/db", () => ({
  db: {
    transaction: vi.fn(),
  },
  runtimePool: {},
}));

vi.mock("@/db/tenant-transaction", () => ({
  withTenantTransaction: vi.fn((_context, callback) => callback({})),
}));

// Mock repositories and services used by KioskPaymentService
const mockCurrentMercadoPago = vi.fn();
const mockDecryptTokens = vi.fn();
const mockCreatePaymentAttempt = vi.fn();
const mockAttachPreference = vi.fn();

vi.mock("@/features/payments/infrastructure/integration.repository", () => {
  return {
    IntegrationRepository: vi.fn().mockImplementation(function () {
      return {
        currentMercadoPago: mockCurrentMercadoPago,
        decryptTokens: mockDecryptTokens,
        createPaymentAttempt: mockCreatePaymentAttempt,
        attachPreference: mockAttachPreference,
      };
    }),
  };
});

const mockIdempotencyClaim = vi.fn();
const mockIdempotencyComplete = vi.fn();
const mockIdempotencyFail = vi.fn();

vi.mock("@/lib/idempotency/idempotency.service", () => {
  return {
    IdempotencyService: vi.fn().mockImplementation(function () {
      return {
        claim: mockIdempotencyClaim,
        complete: mockIdempotencyComplete,
        fail: mockIdempotencyFail,
      };
    }),
  };
});

const mockLoadSelection = vi.fn();
const mockCartCreate = vi.fn();

vi.mock("@/features/cart/infrastructure/cart.repository", () => {
  return {
    CartRepository: vi.fn().mockImplementation(function () {
      return {
        loadSelection: mockLoadSelection,
        create: mockCartCreate,
      };
    }),
  };
});

describe("Story 2.1: Kiosk Payment Session Domain & HTTP", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("Zod Validation Schema (createKioskPaymentSessionSchema)", () => {
    it("accepts valid kiosk payment session request", () => {
      const valid = {
        items: [
          {
            catalogItemId: "11111111-1111-4111-8111-111111111111",
            quantity: 2,
          },
        ],
        customer: {
          name: "Martín Autoservicio",
        },
      };

      const parsed = createKioskPaymentSessionSchema.parse(valid);
      expect(parsed.items).toHaveLength(1);
      expect(parsed.customer.name).toBe("Martín Autoservicio");
    });

    it("rejects Posnet in both QR sessions and discount previews", () => {
      const body = {
        items: [{ catalogItemId: "11111111-1111-4111-8111-111111111111", quantity: 1 }],
        discountCode: "PROMO10",
        tender: "posnet",
      };
      for (const schema of [createKioskPaymentSessionSchema, kioskDiscountPreviewSchema]) {
        const result = schema.safeParse(body);
        expect(result.success).toBe(false);
        if (!result.success) expect(kioskPaymentErrorResponse(result.error, "corr-test").status).toBe(422);
      }
    });

    it.each(["cash", "mercadopago", undefined])("accepts %s in a discount preview", (tender) => {
      const parsed = kioskDiscountPreviewSchema.parse({
        items: [{ catalogItemId: "11111111-1111-4111-8111-111111111111", quantity: 1 }],
        discountCode: "PROMO10",
        tender,
      });
      expect(parsed.tender).toBe(tender);
    });

    it("accepts an optional discount code", () => {
      const parsed = createKioskPaymentSessionSchema.parse({
        items: [
          {
            catalogItemId: "11111111-1111-4111-8111-111111111111",
            quantity: 1,
          },
        ],
        discountCode: "PROMO10",
      });

      expect(parsed.discountCode).toBe("PROMO10");
    });

    it("rejects an oversized discount code", () => {
      expect(() =>
        createKioskPaymentSessionSchema.parse({
          items: [
            {
              catalogItemId: "11111111-1111-4111-8111-111111111111",
              quantity: 1,
            },
          ],
          discountCode: "X".repeat(51),
        }),
      ).toThrow();
    });

    it("rejects empty items array", () => {
      expect(() =>
        createKioskPaymentSessionSchema.parse({
          items: [],
        }),
      ).toThrow();
    });

    it("rejects invalid UUIDs or negative quantities", () => {
      expect(() =>
        createKioskPaymentSessionSchema.parse({
          items: [{ catalogItemId: "not-a-uuid", quantity: 1 }],
        }),
      ).toThrow();

      expect(() =>
        createKioskPaymentSessionSchema.parse({
          items: [
            {
              catalogItemId: "11111111-1111-4111-8111-111111111111",
              quantity: 0,
            },
          ],
        }),
      ).toThrow();
    });
  });

  describe("HTTP Error Responses (kioskPaymentErrorResponse)", () => {
    it("maps PaymentGatewayNotConfiguredError to HTTP 422 with RFC 7807 problem details", async () => {
      const error = new PaymentGatewayNotConfiguredError();
      const response = kioskPaymentErrorResponse(error, "corr-123");

      expect(response.status).toBe(422);
      const body = await response.json();
      expect(body.code).toBe("PAYMENT_GATEWAY_NOT_CONFIGURED");
      expect(body.title).toBe("Mercado Pago no configurado");
      expect(body.correlationId).toBe("corr-123");
    });

    it("maps KioskPaymentItemUnavailableError to HTTP 409", async () => {
      const error = new KioskPaymentItemUnavailableError(
        "Product is unavailable.",
      );
      const response = kioskPaymentErrorResponse(error, "corr-456");

      expect(response.status).toBe(409);
      const body = await response.json();
      expect(body.code).toBe("PAYMENT_ITEMS_CONFLICT");
      expect(body.detail).toBe("Product is unavailable.");
    });
  });

  describe("KioskPaymentService application logic", () => {
    const mockContext: TenantContext = createVerifiedTenantContext({
      tenantId: "00000000-0000-4000-8000-000000000001",
      locationId: "00000000-0000-4000-8000-000000000002",
      correlationId: "corr-kiosk-test",
      source: "administrative",
      actor: { kind: "system", process: "kiosk-terminal-1" },
    });

    it("throws PaymentGatewayNotConfiguredError if tenant has no active Mercado Pago account", async () => {
      mockCurrentMercadoPago.mockResolvedValueOnce(null);

      const service = new KioskPaymentService();

      await expect(
        service.createSession({
          context: mockContext,
          body: {
            items: [
              {
                catalogItemId: "11111111-1111-4111-8111-111111111111",
                quantity: 1,
              },
            ],
          },
          idempotencyKey: "idem-key-1",
          baseUrl: "https://kiosk.komanda.test",
        }),
      ).rejects.toThrow(PaymentGatewayNotConfiguredError);
    });

    it("replays idempotency claim when already completed", async () => {
      const existingResponse: KioskPaymentSessionResponse = {
        paymentAttemptId: "att-123",
        cartId: "cart-123",
        total: "3500.00",
        currency: "ARS",
        qrData: "https://mercadopago.com/init_point_cached",
        expiresAt: "2026-09-23T16:02:00.000Z",
        timeoutSeconds: 120,
      };

      mockCurrentMercadoPago.mockResolvedValueOnce({
        id: "acc-1",
        status: "active",
      });
      mockIdempotencyClaim.mockResolvedValueOnce({
        replayed: true,
        status: 201,
        body: existingResponse,
      });

      const service = new KioskPaymentService();
      const result = await service.createSession({
        context: mockContext,
        body: {
          items: [
            {
              catalogItemId: "11111111-1111-4111-8111-111111111111",
              quantity: 1,
            },
          ],
        },
        idempotencyKey: "idem-key-replay",
        baseUrl: "https://kiosk.komanda.test",
      });

      expect(result).toEqual(existingResponse);
      expect(mockCartCreate).not.toHaveBeenCalled();
    });

    it("creates full kiosk payment session with 120s TTL and QR preference", async () => {
      mockCurrentMercadoPago.mockResolvedValueOnce({
        id: "acc-1",
        status: "active",
        webhookRoutingKey: "routing-key-1",
      });

      mockIdempotencyClaim.mockResolvedValueOnce({
        replayed: false,
        recordId: "claim-rec-1",
        requestHash: "hash-1",
      });

      mockDecryptTokens.mockReturnValueOnce({
        accessToken: "TEST-TOKEN",
      });

      mockLoadSelection.mockResolvedValueOnce({
        id: "11111111-1111-4111-8111-111111111111",
        currency: "ARS",
        name: "Coca-Cola 500ml",
        price: "1500.00",
        status: "active",
        addonGroups: [],
        imageUrl: null,
      });

      mockCartCreate.mockImplementationOnce(async (args) => ({
        id: "cart-uuid-1",
        total: args.total,
        currency: args.currency,
        expiresAt: args.expiresAt,
        lines: args.lines,
      }));

      mockCreatePaymentAttempt.mockResolvedValueOnce({
        id: "att-uuid-1",
      });

      const mockMpClient = {
        createPreference: vi.fn().mockResolvedValueOnce({
          preferenceId: "pref-101",
          redirectUrl: "https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=pref-101",
        }),
      };

      // Mock database selects for tenant currency and primary location
      vi.mocked(withTenantTransaction).mockImplementationOnce(async (_ctx, callback) => {
        const tx = {
          select: vi.fn().mockReturnValue({
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                limit: vi
                  .fn()
                  .mockResolvedValueOnce([{ currency: "ARS" }])
                  .mockResolvedValueOnce([{ id: "loc-1" }]),
              }),
            }),
          }),
        };
        return callback(tx as unknown as Parameters<typeof callback>[0]);
      });

      const service = new KioskPaymentService(mockMpClient as unknown as ConstructorParameters<typeof KioskPaymentService>[0]);
      const result = await service.createSession({
        context: mockContext,
        body: {
          items: [
            {
              catalogItemId: "11111111-1111-4111-8111-111111111111",
              quantity: 2,
            },
          ],
          customer: { name: "Cliente Autoservicio" },
        },
        idempotencyKey: "idem-key-new",
        baseUrl: "https://kiosk.komanda.test",
      });

      expect(result.paymentAttemptId).toBe("att-uuid-1");
      expect(result.total).toBe("3000.00");
      expect(result.currency).toBe("ARS");
      expect(result.qrData).toContain("pref-101");
      expect(result.timeoutSeconds).toBe(120);
      expect(mockAttachPreference).toHaveBeenCalledWith({
        attemptId: "att-uuid-1",
        integrationAccountId: "acc-1",
        preferenceId: "pref-101",
      });
      expect(mockIdempotencyComplete).toHaveBeenCalledWith("claim-rec-1", 201, result);
    });

    it("cancels pending payment attempt idempotently", async () => {
      mockIdempotencyClaim.mockResolvedValueOnce({
        replayed: false,
        recordId: "cancel-claim-1",
        requestHash: "cancel-hash-1",
      });

      const mockUpdate = vi.fn().mockReturnValue({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValueOnce([]),
        }),
      });

      vi.mocked(withTenantTransaction).mockImplementationOnce(async (_ctx, callback) => {
        const tx = {
          select: vi.fn().mockReturnValue({
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                limit: vi.fn().mockResolvedValueOnce([
                  {
                    id: "att-cancel-1",
                    tenantId: mockContext.tenantId,
                    status: "pending",
                  },
                ]),
              }),
            }),
          }),
          update: mockUpdate,
        };
        return callback(tx as unknown as Parameters<typeof callback>[0]);
      });

      const service = new KioskPaymentService();
      const result = await service.cancelAttempt({
        context: mockContext,
        attemptId: "att-cancel-1",
        idempotencyKey: "idem-cancel-key",
      });

      expect(result.status).toBe("cancelled");
      expect(result.cancelledAt).toBeDefined();
      expect(mockIdempotencyComplete).toHaveBeenCalledWith("cancel-claim-1", 200, result);
    });

    it("returns pending status with secondsRemaining for active attempt", async () => {
      const futureExpiresAt = new Date(Date.now() + 95_000);
      vi.mocked(withTenantTransaction).mockImplementationOnce(async (_ctx, callback) => {
        const tx = {
          select: vi.fn().mockReturnValue({
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                limit: vi
                  .fn()
                  .mockResolvedValueOnce([
                    {
                      id: "att-status-1",
                      tenantId: mockContext.tenantId,
                      cartId: "cart-status-1",
                      status: "pending",
                      amount: "3500.00",
                      createdAt: new Date(),
                    },
                  ])
                  .mockResolvedValueOnce([
                    {
                      expiresAt: futureExpiresAt,
                    },
                  ]),
              }),
            }),
          }),
        };
        return callback(tx as unknown as Parameters<typeof callback>[0]);
      });

      const service = new KioskPaymentService();
      const result = await service.getAttemptStatus({
        context: mockContext,
        attemptId: "att-status-1",
      });

      expect(result.status).toBe("pending");
      expect(result.secondsRemaining).toBeGreaterThan(80);
      expect(result.secondsRemaining).toBeLessThanOrEqual(96);
    });

    function stubPoll(overrides: Record<string, unknown> = {}, expiresIn = 50_000, claim = true) {
      const attempt = {
        id: "qr-attempt", cartId: "qr-cart", tenantId: mockContext.tenantId,
        status: "processing", integrationAccountId: "seller", providerPreferenceId: "pref",
        createdAt: new Date(Date.now() - 70_000), updatedAt: new Date(Date.now() - 10_000),
        amount: "1800.00", ...overrides,
      };
      const limit = vi.fn().mockResolvedValueOnce([attempt]).mockResolvedValueOnce([
        attempt.status === "approved"
          ? { id: "order-19", purchaseNumber: 19, paymentStatus: "paid" }
          : { expiresAt: new Date(Date.now() + expiresIn) },
      ]);
      const returning = vi.fn().mockResolvedValue(claim ? [{ id: attempt.id }] : []);
      vi.mocked(withTenantTransaction).mockImplementationOnce(async (_ctx, callback) => callback({
        select: () => ({ from: () => ({ where: () => ({ limit }) }) }),
        update: () => ({ set: () => ({ where: () => ({ returning }) }) }),
      } as unknown as Parameters<typeof callback>[0]));
      return returning;
    }

    const poll = () => new KioskPaymentService().getAttemptStatus({ context: mockContext, attemptId: "qr-attempt" });

    it("recovers a payment on poll and only exposes the committed order", async () => {
      stubPoll();
      stubPoll({ status: "approved", providerPaymentId: "101" });
      mockCurrentMercadoPago.mockResolvedValueOnce({ id: "seller", status: "active" });
      mockDecryptTokens.mockReturnValueOnce({ accessToken: "private" });
      reconcile.mockResolvedValueOnce(true);
      expect(await poll()).toEqual({
        status: "approved", orderId: "order-19", purchaseNumber: "19", total: "1800.00", paymentId: "101",
      });
      expect(reconcile).toHaveBeenCalledWith(expect.objectContaining({ cartId: "qr-cart", attemptId: "qr-attempt" }));
    });

    it("skips rapid retries, a lost claim and a different linked seller", async () => {
      const rapid = stubPoll({ updatedAt: new Date() });
      stubPoll({}, 50_000, false);
      stubPoll();
      mockCurrentMercadoPago.mockResolvedValueOnce({ id: "another-seller", status: "active" });
      for (let i = 0; i < 3; i++) expect((await poll()).status).toBe("pending");
      expect(rapid).not.toHaveBeenCalled();
      expect(reconcile).not.toHaveBeenCalled();
    });

    it("checks at expiry and keeps polling if the provider is unavailable", async () => {
      stubPoll({ updatedAt: new Date(Date.now() - 2000) }, -500);
      mockCurrentMercadoPago.mockResolvedValueOnce({ id: "seller", status: "active" });
      mockDecryptTokens.mockReturnValueOnce({ accessToken: "private" });
      reconcile.mockRejectedValueOnce(new Error("timeout"));
      expect(await poll()).toEqual({ status: "pending", secondsRemaining: 0 });
      expect(reconcile).toHaveBeenCalledOnce();
    });

    it("expires only after the final search and a local reread find no approval", async () => {
      stubPoll({}, -500);
      stubPoll({}, -500);
      mockCurrentMercadoPago.mockResolvedValueOnce({ id: "seller", status: "active" });
      mockDecryptTokens.mockReturnValueOnce({ accessToken: "private" });
      reconcile.mockResolvedValueOnce(false);
      expect(await poll()).toEqual({ status: "expired", reason: "timeout_reached" });
      expect(reconcile).toHaveBeenCalledOnce();
    });

    it("returns approved status with order details when webhook completed", async () => {
      vi.mocked(withTenantTransaction).mockImplementationOnce(async (_ctx, callback) => {
        const tx = {
          select: vi.fn().mockReturnValue({
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                limit: vi
                  .fn()
                  .mockResolvedValueOnce([
                    {
                      id: "att-status-app",
                      tenantId: mockContext.tenantId,
                      status: "approved",
                      amount: "3500.00",
                      providerPaymentId: "mp-pay-9988",
                    },
                  ])
                  .mockResolvedValueOnce([
                    {
                      id: "ord-approved-1",
                      paymentStatus: "paid",
                      purchaseNumber: 1042,
                    },
                  ]),
              }),
            }),
          }),
        };
        return callback(tx as unknown as Parameters<typeof callback>[0]);
      });

      const service = new KioskPaymentService();
      const result = await service.getAttemptStatus({
        context: mockContext,
        attemptId: "att-status-app",
      });

      expect(result.status).toBe("approved");
      expect(result.orderId).toBe("ord-approved-1");
      expect(result.purchaseNumber).toBe("1042");
      expect(result.total).toBe("3500.00");
      expect(result.paymentId).toBe("mp-pay-9988");
    });

    it.each(["2450.00", "4200.00", "4203.70", "420.37"])("preserves a weighted subtotal of %s in QR and discount preview", async (amount) => {
      mockCurrentMercadoPago.mockResolvedValueOnce({
        id: "acc-1",
        status: "active",
        webhookRoutingKey: "routing-key-1",
      });

      mockIdempotencyClaim.mockResolvedValueOnce({
        replayed: false,
        recordId: "claim-rec-weighted",
        requestHash: "hash-weighted",
      });

      mockDecryptTokens.mockReturnValueOnce({
        accessToken: "TEST-TOKEN",
      });

      mockLoadSelection.mockResolvedValue({
        id: "22222222-2222-4222-8222-222222222222",
        currency: "ARS",
        name: "Jamón Cocido",
        itemType: "weighted",
        price: "15000.00",
        status: "active",
        addonGroups: [],
        imageUrl: null,
      });

      mockCartCreate.mockImplementationOnce(async (args) => ({
        id: "cart-weighted-1",
        total: args.total,
        currency: args.currency,
        expiresAt: args.expiresAt,
        lines: args.lines,
      }));

      mockCreatePaymentAttempt.mockResolvedValueOnce({
        id: "att-weighted-1",
      });

      const mockMpClient = {
        createPreference: vi.fn().mockResolvedValueOnce({
          preferenceId: "pref-weighted-1",
          redirectUrl: "https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=pref-weighted-1",
        }),
      };

      vi.mocked(withTenantTransaction).mockImplementationOnce(async (_ctx, callback) => {
        const tx = {
          select: vi.fn().mockReturnValue({
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                limit: vi
                  .fn()
                  .mockResolvedValueOnce([{ currency: "ARS" }])
                  .mockResolvedValueOnce([{ id: "loc-1" }]),
              }),
            }),
          }),
        };
        return callback(tx as unknown as Parameters<typeof callback>[0]);
      });

      const service = new KioskPaymentService(
        mockMpClient as unknown as ConstructorParameters<typeof KioskPaymentService>[0],
      );
      const sessionResult = await service.createSession({
        context: mockContext,
        body: {
          items: [
            {
              catalogItemId: "22222222-2222-4222-8222-222222222222",
              quantity: 1,
              calculatedSubtotal: amount,
            },
          ],
        },
        idempotencyKey: "idem-weighted-session",
        baseUrl: "https://kiosk.komanda.test",
      });

      expect(sessionResult.total).toBe(amount);
      expect(mockCreatePaymentAttempt).toHaveBeenCalledWith(expect.objectContaining({ amount }));
      expect(mockMpClient.createPreference).toHaveBeenCalledWith(
        expect.objectContaining({ cart: expect.objectContaining({ total: amount }) }),
      );
      expect(mockCartCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          subtotal: amount,
          total: amount,
          lines: [
            expect.objectContaining({
              resourceId: "22222222-2222-4222-8222-222222222222",
              itemType: "weighted",
              quantity: 1,
              unitPrice: amount,
              lineTotal: amount,
            }),
          ],
        }),
      );

      // The discount preview must use the same amount as the QR session.
      vi.mocked(withTenantTransaction).mockImplementationOnce(async (_ctx, callback) => {
        const tx = {
          select: vi.fn().mockReturnValue({
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                limit: vi
                  .fn()
                  .mockResolvedValueOnce([{ currency: "ARS" }])
                  .mockResolvedValueOnce([]), // discount not found -> returns calculated subtotal
              }),
            }),
          }),
        };
        return callback(tx as unknown as Parameters<typeof callback>[0]);
      });

      const preview = await service.previewDiscount({
        context: mockContext,
        body: {
          items: [
            {
              catalogItemId: "22222222-2222-4222-8222-222222222222",
              quantity: 1,
              calculatedSubtotal: amount,
            },
          ],
          discountCode: "NOEXISTE",
        },
      });

      expect(preview.subtotal).toBe(amount);
      expect(preview.total).toBe(amount);
    });
  });
});
