import "server-only";
import { and, eq, lte, sql } from "drizzle-orm";
import { tenantOrders } from "@/db/schema";
import { withTenantTransaction, type TenantTransaction } from "@/db/tenant-transaction";
import { OrderConflictError, OrderNotFoundError } from "@/features/orders/application/order-errors";
import { OrderRepository, type OrderView } from "@/features/orders/infrastructure/order.repository";
import type { FulfillmentStatus } from "@/features/orders/domain/order.rules";
import type { TenantContext } from "@/lib/tenant-context/types";
import { planAction } from "../domain/actions";
import type { PedidosYaOrder, PendingAction } from "../domain/types";
import { integrationForTenant, type Vendor } from "../infrastructure/config";
import { releaseStock, reserveStock } from "../infrastructure/inventory";
import { MiddlewareError, updateRemoteOrder } from "../infrastructure/middleware";
import { recordOrderChange } from "./order-events";

type Row = typeof tenantOrders.$inferSelect;
type ExternalOrder = Row & { pedidosYa: PedidosYaOrder };

function byOrder(context: TenantContext, id: string) {
  return and(
    eq(tenantOrders.tenantId, context.tenantId),
    eq(tenantOrders.id, id),
    eq(tenantOrders.source, "pedidosya"),
  );
}

async function lockedOrder(
  tx: TenantTransaction,
  context: TenantContext,
  orderId: string,
  vendor: Vendor,
) {
  const [row] = await tx.select().from(tenantOrders).where(byOrder(context, orderId)).for("update");
  if (
    !row?.pedidosYa ||
    row.locationId !== vendor.locationId ||
    row.pedidosYa.remoteId !== vendor.remoteId ||
    row.pedidosYa.platformRestaurantId !== vendor.platformRestaurantId
  )
    throw new OrderNotFoundError();
  return row as ExternalOrder;
}

async function save(
  tx: TenantTransaction,
  context: TenantContext,
  row: ExternalOrder,
  status: FulfillmentStatus,
  reason: string,
  acceptanceTime?: string,
) {
  const data = row.pedidosYa;
  const accepting = status === "preparing" && row.fulfillmentStatus === "awaiting_acceptance";
  if (status === "cancelled") await releaseStock(tx, context.tenantId, data);
  const now = new Date();
  const expires =
    status === "awaiting_acceptance" && data.info.expiresAt ? new Date(data.info.expiresAt) : null;
  await tx
    .update(tenantOrders)
    .set({
      fulfillmentStatus: status,
      pedidosYa: data,
      pedidosYaRetryAt: data.action ? (data.action.leaseId ? row.pedidosYaRetryAt : now) : expires,
      approvedAt: accepting ? now : undefined,
      estimatedReadyAt: acceptanceTime ? new Date(acceptanceTime) : undefined,
      deliveredAt: status === "delivered" ? now : undefined,
      updatedAt: now,
      version: row.version + 1,
    })
    .where(byOrder(context, row.id));
  const repo = new OrderRepository(tx, context);
  await repo.appendTransitionEvent({
    orderId: row.id,
    fromStatus: row.fulfillmentStatus,
    toStatus: status,
    reason,
  });
  const result = await repo.findById(row.id);
  if (!result) throw new OrderNotFoundError();
  await recordOrderChange(tx, context, result, "order.transitioned", accepting);
  return result;
}

function clearAction(data: PedidosYaOrder) {
  delete data.action;
  delete data.info.pendingAction;
  delete data.info.syncError;
}

async function complete(
  tx: TenantTransaction,
  context: TenantContext,
  row: ExternalOrder,
  action: PendingAction,
) {
  clearAction(row.pedidosYa);
  const next = {
    accept: "preparing",
    reject: "cancelled",
    ready: "ready",
    picked_up: "delivered",
  } as const;
  return save(
    tx,
    context,
    row,
    next[action.type],
    action.reason ?? action.type,
    action.acceptanceTime,
  );
}

export async function queueOrderAction(
  tx: TenantTransaction,
  context: TenantContext,
  order: OrderView,
  version: number,
  request: Parameters<typeof planAction>[2],
) {
  const integration = integrationForTenant(context.tenantId);
  if (!integration) throw new OrderConflictError("PedidosYa no está configurado.");
  const row = await lockedOrder(tx, context, order.id, integration.vendor);
  if (row.version !== version) throw new OrderConflictError("Order version is stale.");
  const data = row.pedidosYa;
  const action = planAction(data, row.fulfillmentStatus, request, new Date());
  if (action.type === "accept") await reserveStock(tx, order, data, true);
  if (!data.callbacks[action.type]) {
    // Delivery Hero does not expect a callback for every type of delivery.
    if (action.type === "accept" || action.type === "reject") throw new OrderConflictError();
    return complete(tx, context, row, action);
  }
  data.action = action;
  data.info.pendingAction = action.type;
  delete data.info.syncError;
  return save(tx, context, row, row.fulfillmentStatus, action.reason ?? action.type);
}

async function cancel(
  tx: TenantTransaction,
  context: TenantContext,
  row: ExternalOrder,
  reason: string,
) {
  clearAction(row.pedidosYa);
  return save(tx, context, row, "cancelled", reason);
}

// A short lease permits a web request and multiple worker replicas to share delivery.
// No database transaction is held open during OAuth or the partner's callback.
export async function processOrderAction(context: TenantContext, orderId: string) {
  const integration = integrationForTenant(context.tenantId);
  if (!integration) throw new OrderConflictError();
  const { vendor, config } = integration;
  const claim = await withTenantTransaction(context, async (tx) => {
    const row = await lockedOrder(tx, context, orderId, vendor);
    const data = row.pedidosYa;
    if (!row.pedidosYaRetryAt || row.pedidosYaRetryAt.getTime() > Date.now()) return null;
    if (
      row.fulfillmentStatus === "awaiting_acceptance" &&
      data.info.expiresAt &&
      Date.parse(data.info.expiresAt) <= Date.now()
    ) {
      await cancel(tx, context, row, "expired");
      return null;
    }
    if (!data.action) return null;
    const action = data.action;
    action.leaseId = crypto.randomUUID();
    action.attempts++;
    await tx
      .update(tenantOrders)
      .set({
        pedidosYa: data,
        pedidosYaRetryAt: new Date(Date.now() + 30_000),
      })
      .where(byOrder(context, row.id));
    return { action, url: data.callbacks[action.type]! };
  });

  if (claim) {
    const { action, url } = claim;
    let failure: MiddlewareError | undefined;
    try {
      await updateRemoteOrder(config, url, orderId, action);
    } catch (error) {
      failure = error instanceof MiddlewareError ? error : new MiddlewareError(true);
    }
    await withTenantTransaction(context, async (tx) => {
      const row = await lockedOrder(tx, context, orderId, vendor);
      const data = row.pedidosYa;
      // A cancellation received during the request wins over the stale reply.
      if (!data.action || data.action.leaseId !== action.leaseId) return;
      if (!failure) return complete(tx, context, row, action);
      if (failure.cancelled) return cancel(tx, context, row, "ORDER_CANCELLED");
      if (failure.retryable && Date.now() - Date.parse(action.startedAt) < 300_000) {
        await tx
          .update(tenantOrders)
          .set({ pedidosYaRetryAt: new Date(Date.now() + 10_000) })
          .where(byOrder(context, row.id));
        return;
      }
      if (action.type === "accept") await releaseStock(tx, context.tenantId, data);
      clearAction(data);
      data.info.syncError = "not_confirmed";
      return save(tx, context, row, row.fulfillmentStatus, "not_confirmed");
    });
  }
  return withTenantTransaction(context, async (tx) => {
    const result = await new OrderRepository(tx, context).findById(orderId);
    if (!result) throw new OrderNotFoundError();
    return result;
  });
}

export async function handleStatus(
  context: TenantContext,
  vendor: Vendor,
  orderId: string,
  status: string,
) {
  return withTenantTransaction(context, async (tx) => {
    const row = await lockedOrder(tx, context, orderId, vendor);
    if (row.fulfillmentStatus === "cancelled" || row.fulfillmentStatus === "delivered") return;
    if (status === "ORDER_CANCELLED") return cancel(tx, context, row, status);
    if (status === "ORDER_PICKED_UP" && row.fulfillmentStatus !== "awaiting_acceptance") {
      clearAction(row.pedidosYa);
      return save(tx, context, row, "delivered", status);
    }
    if (
      [
        "COURIER_ARRIVED_AT_VENDOR",
        "SHOW_RIDER_WAITING_WARNING",
        "HIDE_RIDER_WAITING_WARNING",
      ].includes(status)
    ) {
      const arrived = status !== "HIDE_RIDER_WAITING_WARNING";
      if (row.pedidosYa.info.courierArrived === arrived) return;
      row.pedidosYa.info.courierArrived = arrived;
      return save(tx, context, row, row.fulfillmentStatus, status);
    }
  });
}

export async function processDueOrders(context: TenantContext, vendor: Vendor) {
  const due = await withTenantTransaction(context, (tx) =>
    tx
      .select({ id: tenantOrders.id })
      .from(tenantOrders)
      .where(
        and(
          eq(tenantOrders.tenantId, context.tenantId),
          eq(tenantOrders.locationId, vendor.locationId),
          lte(tenantOrders.pedidosYaRetryAt, sql`now()`),
        ),
      )
      .orderBy(tenantOrders.pedidosYaRetryAt)
      .limit(25),
  );
  for (let i = 0; i < due.length; i += 5) {
    await Promise.all(due.slice(i, i + 5).map((order) => processOrderAction(context, order.id)));
  }
}
