import "server-only";

import { and, eq, gt, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { orderLines, outboxEvents, tenantOrders, tenants, tenantSettings } from "@/db/schema";
import { withTenantIdTransaction } from "@/db/tenant-transaction";
import { sendOwnerCashOrderTelegram, sendTelegramCashTest, telegramSenderEnabled } from "@/features/orders/infrastructure/telegram.client";
import { emitMetric } from "@/lib/observability/metrics";
import { OutboxDispatcher, type ClaimedOutboxEvent } from "@/lib/outbox/outbox-dispatcher";
import { OUTBOX_EVENT_TYPES } from "@/lib/outbox/outbox-event-types";

const eventType = OUTBOX_EVENT_TYPES.ORDER_TELEGRAM_OWNER_CASH_CREATED;
const testType = OUTBOX_EVENT_TYPES.TELEGRAM_CASH_TEST;

async function notifyTest(event: ClaimedOutboxEvent) {
  const { tenantId } = event;
  if (event.aggregateType !== "tenant" || event.aggregateId !== tenantId) {
    throw new Error("Invalid Telegram test reference.");
  }
  const [recipient] = await withTenantIdTransaction(tenantId, tx => tx.select({
    chatId: tenantSettings.ownerCashAlertTelegramChatId,
    business: tenants.name,
  }).from(tenantSettings)
    .innerJoin(tenants, eq(tenants.id, tenantSettings.tenantId))
    .innerJoin(outboxEvents, eq(outboxEvents.tenantId, tenantSettings.tenantId))
    .where(and(
      eq(tenantSettings.tenantId, tenantId),
      eq(tenants.preset, "express_retail"),
      ne(tenants.status, "suspended"),
      eq(outboxEvents.id, event.id),
      eq(outboxEvents.eventType, testType),
      gt(outboxEvents.createdAt, sql`now() - interval '5 minutes'`),
      lte(tenantSettings.ownerCashAlertTelegramLinkedAt, outboxEvents.createdAt),
    )));
  if (recipient?.chatId) await sendTelegramCashTest(recipient.chatId, recipient.business);
}

export async function notifyNewCashOrder(event: ClaimedOutboxEvent) {
  const { tenantId, aggregateId: orderId } = event;
  if (event.aggregateType !== "order" || event.payload.orderId !== orderId) {
    throw new Error("Invalid Telegram order reference.");
  }
  const message = await withTenantIdTransaction(tenantId, async (tx) => {
    const [order] = await tx.select({
      chatId: tenantSettings.ownerCashAlertTelegramChatId,
      business: tenants.name,
      tenantSlug: tenants.slug,
      purchaseNumber: tenantOrders.purchaseNumber,
      total: tenantOrders.total,
      currency: tenantOrders.currency,
    }).from(tenantOrders)
      .innerJoin(tenants, eq(tenants.id, tenantOrders.tenantId))
      .innerJoin(tenantSettings, eq(tenantSettings.tenantId, tenantOrders.tenantId))
      .innerJoin(outboxEvents, and(
        eq(outboxEvents.tenantId, tenantOrders.tenantId),
        eq(outboxEvents.aggregateId, tenantOrders.id),
        eq(outboxEvents.id, event.id),
        eq(outboxEvents.eventType, eventType),
      ))
      .where(and(
        eq(tenantOrders.tenantId, tenantId),
        eq(tenantOrders.id, orderId),
        eq(tenants.preset, "express_retail"),
        ne(tenants.status, "suspended"),
        eq(tenantOrders.source, "admin_direct"),
        eq(tenantOrders.tender, "cash"),
        inArray(tenantOrders.paymentStatus, ["paid", "pending"]),
        ne(tenantOrders.fulfillmentStatus, "cancelled"),
        or(isNull(tenantOrders.paymentExpiresAt), gt(tenantOrders.paymentExpiresAt, sql`now()`)),
        // A replacement chat must never receive pending events from a previous link.
        lte(tenantSettings.ownerCashAlertTelegramLinkedAt, outboxEvents.createdAt),
      )).limit(1);
    if (!order?.chatId) return null;

    const items = await tx.select({ name: orderLines.name, quantity: orderLines.quantity })
      .from(orderLines)
      .where(and(eq(orderLines.tenantId, tenantId), eq(orderLines.orderId, orderId)))
      .orderBy(orderLines.createdAt, orderLines.id)
      .limit(11);
    const summary = items.slice(0, 10)
      .map(item => `${item.quantity} × ${item.name.replace(/\s+/g, " ").slice(0, 80)}`);
    if (items.length > 10) summary.push("… y más artículos");
    return {
      chatId: order.chatId,
      tenantSlug: order.tenantSlug,
      business: order.business,
      purchaseNumber: String(order.purchaseNumber),
      amount: `${order.total} ${order.currency}`,
      items: summary.join("\n"),
    };
  });

  if (!message) {
    emitMetric("outbox.consumer_skipped", { tenantId, result: "ignored", tags: { eventType } });
    return;
  }
  // The network call is outside the tenant transaction and the order request.
  await sendOwnerCashOrderTelegram(message);
}

export async function dispatchTelegramCashAlerts(batchSize: number) {
  if (!telegramSenderEnabled()) return;
  const dispatcher = new OutboxDispatcher({
    consumers: { [eventType]: notifyNewCashOrder, [testType]: notifyTest },
    eventTypes: [eventType, testType],
    batchSize: 1,
  });
  // Claim one lease at a time so a slow provider cannot expire an entire batch.
  const deadline = Date.now() + 10_000;
  for (let i = 0; i < batchSize && Date.now() < deadline; i++) {
    const { claimed } = await dispatcher.dispatchOnce();
    if (claimed === 0) break;
  }
}
