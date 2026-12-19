import "server-only";

import { reserveDebin } from "../infrastructure/debin.repository";
import type { DebinSession } from "../domain/debin";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { withTenantTransaction } from "@/db/tenant-transaction";
import { CartRepository } from "@/features/cart/infrastructure/cart.repository";
import {
  CartRevalidationError,
  centsToMoney,
  moneyToCents,
  revalidateCartSelection,
} from "@/features/cart/domain/cart.rules";
import {
  IntegrationRepository,
  PaymentAttemptIdempotencyConflictError,
} from "@/features/payments/infrastructure/integration.repository";
import {
  CouponTenderMismatchError,
  evaluateCouponEligibility,
} from "@/features/discounts/domain/discount.rules";
import { DiscountRepository } from "@/features/discounts/infrastructure/discount.repository";
import {
  PublicTenantService,
  type PublicTenant,
} from "@/features/tenancy/application/public-tenant.service";
import { IdempotencyService } from "@/lib/idempotency/idempotency.service";
import { createVerifiedTenantContext } from "@/lib/tenant-context/types";
import { normalizeWhatsAppRecipient } from "@/features/orders/domain/whatsapp-consent";
import {
  validateScheduledPickupTime,
} from "@/features/orders/domain/order-scheduling";
import type { MercadoPagoTokens } from "@/features/payments/infrastructure/mercadopago-oauth.client";

import { isDeployedEnvironment } from "@/lib/config/environment";

export class PaymentSessionCartUnavailableError extends Error {}
export class PaymentSessionConflictError extends Error {}
export class PaymentSessionProviderUnavailableError extends Error {}
export class OrderingNotSupportedError extends Error {
  name = "OrderingNotSupportedError";
}

const optionalTrimmedString = z.preprocess(
  (value) =>
    typeof value === "string" && value.trim().length === 0
      ? undefined
      : value,
  z.string().trim().optional(),
);

const createPaymentSessionSchema = z
  .object({
    customer: z
      .object({
        name: z.string().trim().min(1),
        email: z.preprocess(
          (value) =>
            typeof value === "string" && value.trim().length === 0
              ? undefined
              : value,
          z.string().trim().email().optional(),
        ),
        phone: optionalTrimmedString,
        whatsappReadyOptIn: z.boolean().optional(),
      })
      .strict()
      .refine(customer => !customer.whatsappReadyOptIn || !!normalizeWhatsAppRecipient(customer.phone), {
        message: "Ingresá un celular válido para recibir avisos por WhatsApp.",
        path: ["phone"],
      }),
    notes: optionalTrimmedString,
    scheduledFor: z.string().datetime({ offset: true }).nullable().optional(),
    paymentMethod: z.literal("debin_spot").optional(),
    cartVersion: z.number().int().positive().optional(),
  })
  .strict();

type CreatePaymentSessionRequest = z.infer<typeof createPaymentSessionSchema>;
type StoredCart = NonNullable<Awaited<ReturnType<CartRepository["find"]>>>;

type PreparedPaymentSession =
  | { completed: true; status: number; body: PaymentSessionResponse | DebinSession }
  | {
      completed: false;
      tenant: PublicTenant;
      cart: StoredCart;
      request: CreatePaymentSessionRequest;
      attemptId: string;
      integrationAccountId: string;
      webhookRoutingKey: string;
      tokens: MercadoPagoTokens;
      idempotencyRecordId: string;
    };

export type PaymentSessionResponse = {
  paymentAttemptId: string;
  preferenceId: string;
  redirectUrl: string;
  sandboxRedirectUrl?: string;
  cartId: string;
  amount: string;
  currency: string;
};

type MercadoPagoPreferenceInput = {
  accessToken: string;
  paymentAttemptId: string;
  routingKey: string;
  cart: StoredCart;
  customer: CreatePaymentSessionRequest["customer"];
  notes?: string;
  baseUrl: string;
};

type MercadoPagoPreferenceResponse = {
  preferenceId: string;
  redirectUrl: string;
  sandboxRedirectUrl?: string;
};

function trailingSlashless(value: string) {
  return value.replace(/\/$/, "");
}

function mercadoPagoApiBaseUrl() {
  const configured = process.env.MERCADOPAGO_API_BASE_URL?.trim();
  if (!configured) return "https://api.mercadopago.com";
  if (
    process.env.KOMANDA_TEST_MODE !== "1" ||
    isDeployedEnvironment()
  ) {
    throw new Error(
      "MERCADOPAGO_API_BASE_URL can only override Mercado Pago in test mode.",
    );
  }
  return trailingSlashless(configured);
}

function splitCustomerName(name: string) {
  const normalized = name.trim().replace(/\s+/g, " ");
  const [firstName, ...rest] = normalized.split(" ");
  return {
    firstName: firstName ?? normalized,
    lastName: rest.join(" "),
  };
}

function fallbackPayerEmail(paymentAttemptId: string) {
  return `checkout+${paymentAttemptId}@example.com`;
}

function paymentNotificationUrl(baseUrl: string, routingKey: string) {
  const url = new URL(
    `/api/v1/integrations/mercadopago/webhooks/${routingKey}`,
    trailingSlashless(baseUrl),
  );
  url.searchParams.set("source_news", "webhooks");
  return url.toString();
}

function checkoutBackUrl(baseUrl: string, status: "success" | "pending" | "failure") {
  return new URL(`/checkout/pay/${status}`, trailingSlashless(baseUrl)).toString();
}

function positiveMoney(value: string | number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0;
}

function lineResourceId(line: StoredCart["lines"][number]) {
  return line.itemId ?? line.comboId ?? line.id;
}

export function buildMercadoPagoPreferenceItems(cart: StoredCart): Array<{
  id: string;
  title: string;
  description?: string;
  picture_url?: string;
  quantity: number;
  currency_id: string;
  unit_price: number;
}> {
  const discountTotalCents = Number(cart.discountTotal) > 0 ? moneyToCents(cart.discountTotal) : 0;

  if (discountTotalCents <= 0) {
    return cart.lines.map((line) => ({
      id: lineResourceId(line),
      title: line.nameSnapshot,
      description: line.note ?? undefined,
      picture_url: line.imageUrlSnapshot ?? undefined,
      quantity: line.quantity,
      currency_id: cart.currency,
      unit_price: Number(Number(line.unitPriceSnapshot).toFixed(2)),
    }));
  }

  const lineTotalCentsList = cart.lines.map((line) =>
    moneyToCents(line.lineTotal),
  );
  const applicableSubtotalCents = lineTotalCentsList.reduce(
    (a, b) => a + b,
    0,
  );

  let allocatedDiscountCents = 0;
  const proratedLines = cart.lines.map((line, idx) => {
    const isLast = idx === cart.lines.length - 1;
    const lineTotalCents = moneyToCents(line.lineTotal);

    let lineDiscountCents: number;
    if (isLast) {
      lineDiscountCents = discountTotalCents - allocatedDiscountCents;
    } else {
      lineDiscountCents = Math.round(
        (lineTotalCents / (applicableSubtotalCents || 1)) * discountTotalCents,
      );
    }
    lineDiscountCents = Math.min(
      lineTotalCents,
      Math.max(0, lineDiscountCents),
    );
    allocatedDiscountCents += lineDiscountCents;

    const discountedLineTotalCents = lineTotalCents - lineDiscountCents;
    return {
      line,
      discountedLineTotalCents,
    };
  });

  const items: Array<{
    id: string;
    title: string;
    description?: string;
    picture_url?: string;
    quantity: number;
    currency_id: string;
    unit_price: number;
  }> = [];

  for (const { line, discountedLineTotalCents } of proratedLines) {
    const qty = line.quantity;
    if (qty === 1) {
      items.push({
        id: lineResourceId(line),
        title: line.nameSnapshot,
        description: line.note ?? undefined,
        picture_url: line.imageUrlSnapshot ?? undefined,
        quantity: 1,
        currency_id: cart.currency,
        unit_price: Number((discountedLineTotalCents / 100).toFixed(2)),
      });
    } else {
      const baseUnitCents = Math.floor(discountedLineTotalCents / qty);
      const remainderCents = discountedLineTotalCents % qty;

      for (let q = 0; q < qty; q++) {
        const unitCents = baseUnitCents + (q < remainderCents ? 1 : 0);
        items.push({
          id: lineResourceId(line),
          title: line.nameSnapshot,
          description: line.note ?? undefined,
          picture_url: line.imageUrlSnapshot ?? undefined,
          quantity: 1,
          currency_id: cart.currency,
          unit_price: Number((unitCents / 100).toFixed(2)),
        });
      }
    }
  }

  return items;
}

export class MercadoPagoCheckoutClient {
  constructor(private readonly timeoutMs = 5_000) {}

  async createPreference(
    input: MercadoPagoPreferenceInput,
  ): Promise<MercadoPagoPreferenceResponse> {
    const { firstName, lastName } = splitCustomerName(input.customer.name);
    const response = await fetch(`${mercadoPagoApiBaseUrl()}/checkout/preferences`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        external_reference: input.cart.id,
        auto_return: "approved",
        notification_url: paymentNotificationUrl(input.baseUrl, input.routingKey),
        back_urls: {
          success: checkoutBackUrl(input.baseUrl, "success"),
          pending: checkoutBackUrl(input.baseUrl, "pending"),
          failure: checkoutBackUrl(input.baseUrl, "failure"),
        },
        expires: Boolean(input.cart.expiresAt),
        expiration_date_to: input.cart.expiresAt?.toISOString(),
        payer: {
          name: firstName,
          surname: lastName || undefined,
          email:
            input.customer.email ??
            fallbackPayerEmail(input.paymentAttemptId),
          phone: input.customer.phone
            ? { number: input.customer.phone.replace(/\D/g, "") }
            : undefined,
        },
        metadata: {
          paymentAttemptId: input.paymentAttemptId,
          cartId: input.cart.id,
          notes: input.notes ?? null,
          customerName: input.customer.name,
          discountCode: input.cart.discountMetadata?.code ?? null,
          discountAmount: input.cart.discountTotal,
        },
        items: buildMercadoPagoPreferenceItems(input.cart),
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
      cache: "no-store",
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      console.error(
        `[payments:mercadopago] Preference creation failed with status ${response.status}:`,
        errorText,
      );
      throw new PaymentSessionProviderUnavailableError(
        "Mercado Pago preference creation failed.",
      );
    }

    const body = (await response.json()) as {
      id?: string;
      init_point?: string;
      sandbox_init_point?: string;
    };

    if (!body.id || !body.init_point) {
      throw new PaymentSessionProviderUnavailableError(
        "Mercado Pago preference response is incomplete.",
      );
    }

    return {
      preferenceId: body.id,
      redirectUrl: body.init_point,
      sandboxRedirectUrl: body.sandbox_init_point,
    };
  }
}

function publicContext(tenant: PublicTenant, correlationId: string) {
  return createVerifiedTenantContext({
    tenantId: tenant.id,
    locationId: tenant.locationId,
    correlationId,
    source: "public",
    actor: { kind: "anonymous", tenantSlug: tenant.slug },
  });
}

export class PaymentSessionService {
  constructor(
    private readonly tenants = new PublicTenantService(),
    private readonly mercadoPago = new MercadoPagoCheckoutClient(),
    private readonly now: () => Date = () => new Date(),
  ) {}

  async create(input: {
    tenantSlug: string;
    cartId: string;
    idempotencyKey: string;
    body: unknown;
    baseUrl: string;
    correlationId?: string;
  }): Promise<PaymentSessionResponse | DebinSession> {
    const request = createPaymentSessionSchema.parse(input.body);
    if (request.paymentMethod === "debin_spot") {
      z.uuid().parse(input.idempotencyKey);
      z.uuid().parse(input.cartId);
      z.number().int().positive().parse(request.cartVersion);
    }
    const tenant = await this.tenants.resolve(input.tenantSlug);

    if (tenant.preset === "express_retail") {
      throw new OrderingNotSupportedError(
        "El comercio opera en modo autoservicio presencial. Los pedidos web no están habilitados.",
      );
    }

    const correlationId = input.correlationId ?? randomUUID();
    const prepared = await this.prepare({
      tenant,
      cartId: input.cartId,
      request,
      idempotencyKey: input.idempotencyKey,
      correlationId,
    });

    if (prepared.completed) return prepared.body;

    try {
      const preference = await this.mercadoPago.createPreference({
        accessToken: prepared.tokens.accessToken,
        paymentAttemptId: prepared.attemptId,
        routingKey: prepared.webhookRoutingKey,
        cart: prepared.cart,
        customer: prepared.request.customer,
        notes: prepared.request.notes,
        baseUrl: input.baseUrl,
      });

      const body: PaymentSessionResponse = {
        paymentAttemptId: prepared.attemptId,
        preferenceId: preference.preferenceId,
        redirectUrl: preference.redirectUrl,
        sandboxRedirectUrl: preference.sandboxRedirectUrl,
        cartId: prepared.cart.id,
        amount: String(prepared.cart.total),
        currency: prepared.cart.currency,
      };

      await withTenantTransaction(
        publicContext(prepared.tenant, correlationId),
        async (transaction) => {
          const integrations = new IntegrationRepository(
            transaction,
            prepared.tenant.id,
          );
          await integrations.attachPreference(
            {
              attemptId: prepared.attemptId,
              integrationAccountId: prepared.integrationAccountId,
              preferenceId: preference.preferenceId,
            },
          );
          await new IdempotencyService(transaction).complete(
            prepared.idempotencyRecordId,
            201,
            body,
          );
        },
      );

      return body;
    } catch (error) {
      await withTenantTransaction(
        publicContext(prepared.tenant, correlationId),
        async (transaction) => {
          await new IdempotencyService(transaction).fail(
            prepared.idempotencyRecordId,
          );
        },
      ).catch(() => undefined);
      throw error;
    }
  }

  private async prepare(input: {
    tenant: PublicTenant;
    cartId: string;
    request: CreatePaymentSessionRequest;
    idempotencyKey: string;
    correlationId: string;
  }): Promise<PreparedPaymentSession> {
    if (input.tenant.preset === "express_retail") {
      throw new OrderingNotSupportedError(
        "El comercio opera en modo autoservicio presencial. Los pedidos web no están habilitados.",
      );
    }

    return withTenantTransaction(
      publicContext(input.tenant, input.correlationId),
      async (transaction) => {
        const integrations = new IntegrationRepository(
          transaction,
          input.tenant.id,
        );

        if (!(await integrations.hasOnlinePaymentsEntitlement())) {
          throw new PaymentSessionConflictError(
            "Online payments are not enabled for this tenant.",
          );
        }

        const account = input.request.paymentMethod === "debin_spot" ? null : await integrations.currentMercadoPago();
        if (input.request.paymentMethod !== "debin_spot" && account?.status !== "active") {
          throw new PaymentSessionProviderUnavailableError(
            "Mercado Pago is not connected for this tenant.",
          );
        }

        const idempotency = new IdempotencyService(transaction);
        const claim = await idempotency.claim({
          tenantId: input.tenant.id,
          scope: `payment-session:${input.cartId}`,
          key: input.idempotencyKey,
          request: input.request,
          retentionSeconds: 60 * 60,
        });
        if (claim.replayed) {
          return {
            completed: true,
            status: claim.status,
            body: claim.body as PaymentSessionResponse,
          };
        }

        const cart = await new CartRepository(
          transaction,
          input.tenant.id,
        ).find(input.cartId, true);

        if (
          !cart ||
          cart.expiresAt <= this.now() ||
          cart.status === "expired" ||
          cart.status === "converted"
        ) {
          throw new PaymentSessionCartUnavailableError("Cart is unavailable.");
        }

        if (
          input.request.cartVersion !== undefined &&
          input.request.cartVersion !== cart.version
        ) {
          throw new PaymentSessionConflictError("Cart version is stale.");
        }

        if (cart.status === "checkout_started") throw new PaymentSessionConflictError("DEBIN pending.");
        if (cart.lines.length === 0 || !positiveMoney(cart.total)) {
          throw new PaymentSessionConflictError("Cart is not payable.");
        }

        if (cart.appliedDiscountCodeId) {
          const discount = await new DiscountRepository(
            transaction,
            input.tenant.id,
          ).findById(cart.appliedDiscountCodeId);

          if (discount) {
            const applicableSubtotalCents = cart.lines.reduce(
              (sum, line) => sum + moneyToCents(line.lineTotal),
              0,
            );
            const eligibility = evaluateCouponEligibility(
              discount,
              applicableSubtotalCents,
              this.now(),
              input.request.paymentMethod ?? "mercadopago",
            );
            if (!eligibility.isEligible) {
              if (eligibility.ineligibilityReason === "COUPON_TENDER_MISMATCH") {
                throw new CouponTenderMismatchError();
              }
              throw new PaymentSessionConflictError(
                `El cupón aplicado ya no es válido (${eligibility.ineligibilityReason}). Quitá el cupón y reintentá.`,
              );
            }
          }
        }

        for (const line of cart.lines) {
          const kind = line.itemId ? "item" : "combo";
          const resourceId = line.itemId ?? line.comboId;
          if (!resourceId) {
            throw new PaymentSessionConflictError(
              "Cart line has no catalog resource.",
            );
          }
          const catalog = await new CartRepository(
            transaction,
            input.tenant.id,
          ).loadSelection(kind, resourceId);
          if (!catalog || catalog.currency !== cart.currency) {
            throw new PaymentSessionConflictError(
              "Cart catalog resource is unavailable.",
            );
          }
          try {
            const current = revalidateCartSelection(
              {
                kind,
                resourceId,
                quantity: line.quantity,
                optionIds: line.options.flatMap((option) =>
                  option.addonOptionId ? [option.addonOptionId] : [],
                ),
              },
              catalog,
            );
            if (centsToMoney(current.unitPriceCents) !== line.unitPriceSnapshot) {
              throw new PaymentSessionConflictError("Cart price changed.");
            }
          } catch (error) {
            if (error instanceof CartRevalidationError) {
              throw new PaymentSessionConflictError(error.message);
            }
            throw error;
          }
        }

        const existingAttempt = await integrations.findActiveByCartId(cart.id);
        if (existingAttempt) {
          throw new PaymentSessionConflictError(
            "A payment session already exists for this cart.",
          );
        }

        const scheduledDate = validateScheduledPickupTime(
          input.request.scheduledFor,
          {
            now: this.now(),
            openingHours: input.tenant.openingHours,
            timezone: input.tenant.timezone,
          },
        );

        if (!account) {
          const body = await reserveDebin(transaction, {
            tenantId: input.tenant.id, channel: "web", cart, now: this.now(),
            customer: input.request.customer, notes: input.request.notes, scheduledFor: scheduledDate,
            idempotencyKey: input.idempotencyKey,
          });
          await idempotency.complete(claim.recordId, 201, body);
          return { completed: true, status: 201, body };
        }

        let attempt;
        try {
          attempt = await integrations.createPaymentAttempt({
            cartId: cart.id,
            integrationAccountId: account.id,
            amount: String(cart.total),
            currency: cart.currency,
            customer: input.request.customer,
            notes: input.request.notes,
            scheduledFor: scheduledDate,
            idempotencyKey: input.idempotencyKey,
          });
        } catch (error) {
          if (error instanceof PaymentAttemptIdempotencyConflictError) {
            throw new PaymentSessionConflictError(error.message);
          }
          throw error;
        }

        return {
          completed: false,
          tenant: input.tenant,
          cart,
          request: input.request,
          attemptId: attempt.id,
          integrationAccountId: account.id,
          webhookRoutingKey: account.webhookRoutingKey,
          tokens: integrations.decryptTokens(account),
          idempotencyRecordId: claim.recordId,
        };
      },
    );
  }
}
