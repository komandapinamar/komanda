import "server-only";

import { and, eq } from "drizzle-orm";
import { isProductionEnvironment } from "@/lib/config/environment";
import { withPlatformServiceTransaction, withTenantTransaction } from "@/db/tenant-transaction";
import { mpFinancialRecords, tenantOrders } from "@/db/schema";
import { moneyToCents } from "@/features/cart/domain/cart.rules";
import { OrderRepository } from "@/features/orders/infrastructure/order.repository";
import {
  IntegrationRepository,
  type MercadoPagoIntegrationAccount,
  WebhookRoutingRepository,
} from "@/features/payments/infrastructure/integration.repository";
import { PrintJobService } from "@/features/printing/application/print-job.service";
import { appendAuditEvent } from "@/lib/audit/audit.service";
import { appendOutboxEvent } from "@/lib/outbox/outbox.service";
import { createVerifiedTenantContext } from "@/lib/tenant-context/types";
import { committedEvent, observeOperation, operationIdentifiers } from "@/lib/observability/telemetry";

export type ReceivedMercadoPagoWebhook = {
  providerEventId: string;
  resourceId: string;
  topic: string;
  action: string | null;
};

export class MercadoPagoWebhookRoutingError extends Error {}
export class MercadoPagoWebhookProviderError extends Error {}
export class MercadoPagoWebhookPaymentMismatchError extends Error {}

export type MercadoPagoPaymentFeeDetail = {
  type: string;
  amount: number | string;
  fee_payer?: string;
};

export type MercadoPagoPaymentTax = {
  type: string;
  amount: number | string;
};

export type MercadoPagoPayment = {
  id: string | number;
  status?: string;
  collector_id?: string | number;
  live_mode?: boolean;
  transaction_amount_refunded?: number | string;
  external_reference?: string | null;
  currency_id?: string;
  preference_id?: string | null;
  metadata?: Record<string, unknown> | null;
  date_approved?: string | null;
  transaction_amount?: number | string;
  transaction_details?: {
    net_received_amount?: number | string;
    total_paid_amount?: number | string;
  };
  fee_details?: Array<MercadoPagoPaymentFeeDetail>;
  taxes_amount?: number | string;
  taxes?: Array<MercadoPagoPaymentTax>;
  charges_details?: Array<{
    type?: string;
    amounts?: { original?: number | string };
    name?: string;
  }>;
  money_release_date?: string | null;
  money_release_status?: "pending" | "released" | string | null;
  date_released?: string | null;
};

export type MercadoPagoPaymentLookup = {
  getPayment(accessToken: string, paymentId: string): Promise<MercadoPagoPayment>;
};

export class MercadoPagoTenantPaymentClient implements MercadoPagoPaymentLookup {
  constructor(private readonly timeoutMs = 5_000) {}

  async findApproval(accessToken: string, cartId: string) {
    const url = new URL("https://api.mercadopago.com/v1/payments/search");
    url.searchParams.set("external_reference", cartId);
    url.searchParams.set("status", "approved");
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) throw new MercadoPagoWebhookProviderError("Payment search failed.");
    const { results, paging } = await response.json();
    if (paging?.total === 0 && Array.isArray(results) && !results.length) return null;
    if (paging?.total !== 1 || !Array.isArray(results) || results.length !== 1 ||
        !/^\d+$/.test(String(results[0]?.id))) {
      throw new MercadoPagoWebhookProviderError("Ambiguous payment search.");
    }
    const paymentId = String(results[0].id);
    const payment = await this.getPayment(accessToken, paymentId);
    if (String(payment.id) !== paymentId || payment.external_reference !== cartId ||
        payment.status !== "approved") {
      throw new MercadoPagoWebhookPaymentMismatchError("Unverified payment approval.");
    }
    return payment;
  }

  async getPayment(accessToken: string, paymentId: string) {
    try {
      const response = await fetch(
        `https://api.mercadopago.com/v1/payments/${encodeURIComponent(paymentId)}`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
          cache: "no-store",
          signal: AbortSignal.timeout(this.timeoutMs),
        },
      );
      if (response.status === 403 || response.status === 404) {
        throw new MercadoPagoWebhookRoutingError("Payment is not available to this seller.");
      }
      if (!response.ok) throw new MercadoPagoWebhookProviderError("Payment lookup failed.");
      const payment = (await response.json()) as MercadoPagoPayment;
      if (!payment?.id) throw new MercadoPagoWebhookProviderError("Invalid payment response.");
      return payment;
    } catch (error) {
      if (error instanceof MercadoPagoWebhookRoutingError || error instanceof MercadoPagoWebhookProviderError) {
        throw error;
      }
      throw new MercadoPagoWebhookProviderError("Payment lookup failed.", { cause: error });
    }
  }
}

function paymentStatus(status: string | undefined) {
  switch (status) {
    case "approved": return "approved" as const;
    case "rejected":
    case "cancelled": return "rejected" as const;
    case "pending":
    case "in_process":
    case "authorized": return "pending" as const;
    default: return "failed" as const;
  }
}

function shouldApplyStatus(
  attempt: { status: string; providerPaymentId: string | null },
  status: ReturnType<typeof paymentStatus>,
  providerPaymentId: string,
) {
  if (attempt.status === "approved") {
    return status === "approved" && attempt.providerPaymentId === providerPaymentId;
  }
  if (status === "pending") {
    return ["initiated", "pending", "processing", "verification_required"].includes(attempt.status);
  }
  return status !== "failed" || attempt.status === "initiated";
}

function metadataString(metadata: Record<string, unknown> | null | undefined, key: string) {
  const value = metadata?.[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function processedAt(payment: MercadoPagoPayment, status: string) {
  return status === "approved"
    ? payment.date_approved
      ? new Date(payment.date_approved)
      : new Date()
    : null;
}

export async function receiveMercadoPagoWebhook(input: {
  routingKey: string;
  event: ReceivedMercadoPagoWebhook;
  payload: Record<string, unknown>;
  correlationId: string;
  paymentClient?: MercadoPagoPaymentLookup;
}) {
  return observeOperation("payment.webhook", { correlationId: input.correlationId }, () => receiveWebhook(input));
}

async function receiveWebhook(input: {
  routingKey: string;
  event: ReceivedMercadoPagoWebhook;
  payload: Record<string, unknown>;
  correlationId: string;
  paymentClient?: MercadoPagoPaymentLookup;
}) {
  const { account, tokens } = await withPlatformServiceTransaction(
    { serviceId: "mercadopago:webhook-router", correlationId: input.correlationId },
    async (transaction) => {
      const account = await new WebhookRoutingRepository(transaction).resolveAccount(input.routingKey);
      if (!account) return { account: null, tokens: null };
      return {
        account,
        tokens: new IntegrationRepository(transaction, account.tenantId).decryptTokens(account),
      };
    },
  );

  if (!account || !tokens) throw new MercadoPagoWebhookRoutingError("Webhook route not found.");
  operationIdentifiers({ tenantId: account.tenantId });
  const payment = await (input.paymentClient ?? new MercadoPagoTenantPaymentClient()).getPayment(
    tokens.accessToken,
    input.event.resourceId,
  );
  const providerPaymentId = String(payment.id);
  if (providerPaymentId !== input.event.resourceId) {
    throw new MercadoPagoWebhookProviderError("Payment response does not match the notification.");
  }
  return applyProviderPayment({
    account, payment, correlationId: input.correlationId,
    notification: { event: input.event, payload: input.payload },
  });
}

export async function reconcileKioskPayment(input: {
  account: MercadoPagoIntegrationAccount;
  accessToken: string;
  cartId: string;
  attemptId: string;
  correlationId: string;
}) {
  const { account, attemptId, correlationId } = input;
  return observeOperation("payment.reconcile", {
    tenantId: account.tenantId, paymentAttemptId: attemptId, correlationId,
  }, async () => {
    const payment = await new MercadoPagoTenantPaymentClient(3_000)
      .findApproval(input.accessToken, input.cartId);
    if (!payment) return false;
    await applyProviderPayment({ account, payment, correlationId, expectedAttemptId: attemptId });
    return true;
  });
}

type ProviderPaymentInput = {
  account: MercadoPagoIntegrationAccount;
  payment: MercadoPagoPayment;
  correlationId: string;
} & (
  | { notification: { event: ReceivedMercadoPagoWebhook; payload: Record<string, unknown> }; expectedAttemptId?: never }
  | { notification?: never; expectedAttemptId: string }
);

// Only server-side lookups using the seller's credentials reach this boundary.
// A status check is not a signed notification and must not create a webhook receipt.
async function applyProviderPayment(input: ProviderPaymentInput) {
  const { account, payment, notification } = input;
  const providerPaymentId = String(payment.id);
  const providerEventId = notification?.event.providerEventId ?? `reconcile:${providerPaymentId}`;
  const status = paymentStatus(payment.status);
  const preferenceId = payment.preference_id ?? metadataString(payment.metadata, "preferenceId")
    ?? metadataString(payment.metadata, "preference_id");
  const context = createVerifiedTenantContext({
    tenantId: account.tenantId,
    correlationId: input.correlationId,
    source: notification ? "webhook" : "background",
    actor: { kind: "service", serviceId: notification ? "mercadopago:webhook" : "payment:reconciler" },
  });

  return withTenantTransaction(context, async (transaction) => {
    const routing = new WebhookRoutingRepository(transaction);
    const paymentRoute = await routing.findRoute({
      tenantId: account.tenantId,
      integrationAccountId: account.id,
      resourceType: "payment",
      externalId: providerPaymentId,
    });
    const preferenceRoute = preferenceId
      ? await routing.findRoute({
          tenantId: account.tenantId,
          integrationAccountId: account.id,
          resourceType: "preference",
          externalId: preferenceId,
        })
      : null;
    const metadataId = metadataString(payment.metadata, "paymentAttemptId")
      ?? metadataString(payment.metadata, "payment_attempt_id");
    const routedId = paymentRoute?.localResourceId ?? preferenceRoute?.localResourceId ?? metadataId;
    const cartId = payment.external_reference;
    // Mercado Pago can omit both the preference and our metadata. Never
    // guess between retries, or resolve a cart against another seller.
    const attemptId = routedId ?? (cartId && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(cartId)
      ? await routing.uniqueAttemptIdForCart({
          tenantId: account.tenantId, integrationAccountId: account.id, cartId,
        })
      : null);
    const attempt = attemptId
      ? await routing.findPaymentAttempt({
          tenantId: account.tenantId,
          integrationAccountId: account.id,
          attemptId,
        })
      : null;
    if (!attempt) {
      // The preference or the local attempt may not be committed yet. Do not
      // acknowledge or deduplicate an event that has not been applied.
      throw new MercadoPagoWebhookRoutingError("Payment attempt not found.");
    }
    if (
      (input.expectedAttemptId && input.expectedAttemptId !== attempt.id) ||
      ((!notification || !routedId || payment.collector_id != null) &&
        String(payment.collector_id) !== account.providerAccountId) ||
      (preferenceId && preferenceId !== attempt.providerPreferenceId) ||
      (metadataId && metadataId !== attempt.id) ||
      (payment.external_reference && payment.external_reference !== attempt.cartId)
    ) {
      throw new MercadoPagoWebhookPaymentMismatchError("Payment reference does not match the checkout.");
    }
    if (status === "approved") {
      const amount = String(payment.transaction_amount ?? "");
      if (Number(payment.transaction_amount_refunded ?? 0) !== 0 ||
          (isProductionEnvironment() && payment.live_mode !== true) ||
          !/^\d{1,10}(?:\.\d{1,2})?$/.test(amount) ||
          moneyToCents(amount) !== moneyToCents(attempt.amount) ||
          payment.currency_id !== attempt.currency) {
        throw new MercadoPagoWebhookPaymentMismatchError("Payment amount or currency does not match the checkout.");
      }
    }
    operationIdentifiers({ paymentAttemptId: attempt.id });
    const event = notification ? await routing.persistEvent({
      tenantId: account.tenantId,
      providerEventId,
      topic: notification.event.topic,
      correlationId: input.correlationId,
      status: "processed",
      payload: { ...notification.payload, resourceId: providerPaymentId, routed: true },
    }) : null;
    if (notification ? !event : attempt.status === "approved") {
      if (notification) committedEvent("webhook.ignored", { result: "ignored" });
      return { tenantId: account.tenantId, duplicate: true, routed: true, paymentAttemptId: attempt.id, webhookEventId: null };
    }

    const outOfOrder = !shouldApplyStatus(attempt, status, providerPaymentId);
    if (!outOfOrder) {
      await routing.attachPaymentResource({ tenantId: account.tenantId, integrationAccountId: account.id, paymentAttemptId: attempt.id, providerPaymentId });
      const updated = await routing.updatePaymentAttemptFromWebhook({
        tenantId: account.tenantId,
        integrationAccountId: account.id,
        paymentAttemptId: attempt.id,
        providerPaymentId,
        status,
        processedAt: processedAt(payment, status),
        failureCode: status === "failed" ? "provider_status" : null,
      });
      if (updated && attempt.status !== status) committedEvent("payment.status_changed", { result: "ok" });
      await appendOutboxEvent(transaction, context, {
        aggregateType: "payment_attempt",
        aggregateId: attempt.id,
        eventType: "mercadopago.payment.updated",
        payload: { providerEventId, status },
      });
      if (status === "approved" && updated) {
        const orders = new OrderRepository(transaction, context);
        let targetOrder: { id: string; locationId: string } | null = null;
        const cart = await orders.loadCart(updated.cartId);
        if (cart && cart.status !== "converted") {
          const result = await orders.createFromCartSnapshot({
            cart,
            source: "mercadopago_webhook",
            tender: "mercadopago",
            paymentStatus: "paid",
            customer: updated.customerSnapshot,
            notes: updated.notes ?? undefined,
            idempotencyKey: `payment-attempt:${updated.id}`,
            paymentAttemptId: updated.id,
            approvedAt: updated.processedAt ?? new Date(),
          });
          if (result.order) {
            operationIdentifiers({ orderId: result.order.id });
            targetOrder = { id: result.order.id, locationId: result.order.locationId };
          }
          if (result.created) {
            committedEvent("order.created", { result: "ok" });
            await appendAuditEvent(transaction, context, {
              action: "order.create_paid",
              resourceType: "order",
              resourceId: result.order.id,
              outcome: "allowed",
              metadata: { paymentAttemptId: updated.id, providerEventId },
            });
            await appendOutboxEvent(transaction, context, {
              aggregateType: "order",
              aggregateId: result.order.id,
              eventType: "order.created",
              payload: { orderId: result.order.id, paymentAttemptId: updated.id },
            });
            try {
              await new PrintJobService().enqueueOrderTicketInTransaction(transaction, context, result.order);
            } catch (printError) {
              console.warn("[webhook] Failed to enqueue print job:", printError);
            }
          }
        } else {
          const [existing] = await transaction
            .select({ id: tenantOrders.id, locationId: tenantOrders.locationId, paymentStatus: tenantOrders.paymentStatus })
            .from(tenantOrders)
            .where(
              and(
                eq(tenantOrders.tenantId, account.tenantId),
                eq(tenantOrders.paymentAttemptId, updated.id),
              ),
            )
            .limit(1);
          if (existing) {
            targetOrder = existing;
            if (existing.paymentStatus === "pending" || existing.paymentStatus === "verification_required") {
              await orders.updatePaymentStatus({ orderId: existing.id, paymentStatus: "paid" });
              await appendOutboxEvent(transaction, context, {
                aggregateType: "order",
                aggregateId: existing.id,
                eventType: "order.paid",
                payload: { orderId: existing.id, previousStatus: existing.paymentStatus },
              });
            }
          }
        }

        if (targetOrder) {
          const rawFeeDetails = Array.isArray(payment.fee_details) ? payment.fee_details : [];
          const feeDetails = rawFeeDetails.map((f) => ({
            type: String(f.type || "mercadopago_fee"),
            amount: Number(f.amount || 0).toFixed(2),
            feePayer: String(f.fee_payer || "collector"),
          }));

          const rawTaxesDetails = Array.isArray(payment.taxes) ? payment.taxes : [];
          const taxesDetails = rawTaxesDetails.map((t) => ({
            type: String(t.type || "tax"),
            amount: Number(t.amount || 0).toFixed(2),
          }));

          const grossNum = payment.transaction_amount != null
            ? Number(payment.transaction_amount)
            : Number(attempt.amount);
          const grossAmount = grossNum.toFixed(2);

          const feeNum = feeDetails.length > 0
            ? feeDetails.reduce((sum, f) => sum + Number(f.amount), 0)
            : (payment.transaction_details?.net_received_amount != null
                ? Math.max(0, grossNum - Number(payment.transaction_details.net_received_amount) - Number(payment.taxes_amount || 0))
                : 0);
          const feeAmount = feeNum.toFixed(2);

          const taxesNum = payment.taxes_amount != null
            ? Number(payment.taxes_amount)
            : (taxesDetails.length > 0 ? taxesDetails.reduce((sum, t) => sum + Number(t.amount), 0) : 0);
          const taxesAmount = taxesNum.toFixed(2);

          const netNum = payment.transaction_details?.net_received_amount != null
            ? Number(payment.transaction_details.net_received_amount)
            : (grossNum - feeNum - taxesNum);
          const netReceivedAmount = netNum.toFixed(2);

          const isFeeInclusiveOfTax = Boolean(
            taxesNum === 0 && feeNum > 0 && taxesDetails.length === 0,
          );

          const moneyReleaseStatus = payment.money_release_status === "released" ? "released" : "pending";
          const moneyReleaseExpectedAt = payment.money_release_date ? new Date(payment.money_release_date) : null;
          const moneyReleasedAt = payment.date_released
            ? new Date(payment.date_released)
            : (moneyReleaseStatus === "released" ? new Date() : null);
          const settlementDate = payment.date_approved ? new Date(payment.date_approved) : new Date();

          await transaction
            .insert(mpFinancialRecords)
            .values({
              tenantId: account.tenantId,
              locationId: targetOrder.locationId,
              orderId: targetOrder.id,
              mpPaymentId: providerPaymentId,
              grossAmount,
              feeAmount,
              feeDetails,
              taxesAmount,
              taxesDetails,
              netReceivedAmount,
              isFeeInclusiveOfTax,
              moneyReleaseStatus,
              moneyReleaseExpectedAt,
              moneyReleasedAt,
              settlementDate,
            })
            .onConflictDoUpdate({
              target: mpFinancialRecords.mpPaymentId,
              set: {
                locationId: targetOrder.locationId,
                orderId: targetOrder.id,
                grossAmount,
                feeAmount,
                feeDetails,
                taxesAmount,
                taxesDetails,
                netReceivedAmount,
                isFeeInclusiveOfTax,
                moneyReleaseStatus,
                moneyReleaseExpectedAt,
                moneyReleasedAt,
                settlementDate,
                updatedAt: new Date(),
              },
            });
        } else {
          // Roll back both the approval and event so a later delivery can complete the order.
          throw new MercadoPagoWebhookRoutingError("Approved payment has no matching order.");
        }
      }
      if (status === "rejected" && updated) {
        const [existing] = await transaction
          .select({ id: tenantOrders.id })
          .from(tenantOrders)
          .where(and(
            eq(tenantOrders.tenantId, account.tenantId),
            eq(tenantOrders.paymentAttemptId, updated.id),
            eq(tenantOrders.paymentStatus, "verification_required"),
          ))
          .limit(1);
        if (existing) {
          await new OrderRepository(transaction, context).updatePaymentStatus({
            orderId: existing.id, paymentStatus: "failed",
          });
        }
      }
    }
    committedEvent(notification ? "webhook.processed" : "payment.reconciled", { result: "ok" });
    return { tenantId: account.tenantId, duplicate: false, routed: true, outOfOrder, paymentAttemptId: attempt.id, webhookEventId: event?.id ?? null };
  });
}
