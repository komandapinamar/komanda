import "server-only";
import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { carts, tenantLocations, tenantOrders, tenantSettings, tenants } from "@/db/schema";
import { withTenantTransaction } from "@/db/tenant-transaction";
import { centsToMoney, moneyToCents } from "@/features/cart/domain/cart.rules";
import { OrderRepository } from "@/features/orders/infrastructure/order.repository";
import type { TenantContext } from "@/lib/tenant-context/types";
import { dispatchSchema, InvalidDispatch, orderInfo, type Dispatch } from "../domain/dispatch";
import type { CallbackUrls, PedidosYaOrder } from "../domain/types";
import type { Integration, Vendor } from "../infrastructure/config";
import { trustedCallback } from "../infrastructure/middleware";
import { mapProducts, reserveStock } from "../infrastructure/inventory";
import { recordOrderChange } from "./order-events";

function callbacks(order: Dispatch, vendor: Vendor, origin: string) {
  const urls = order.callbackUrls;
  const result: CallbackUrls = {};
  try {
    if (vendor.flow === "direct") {
      if (!urls?.orderAcceptedUrl || !urls.orderRejectedUrl) throw new InvalidDispatch();
      result.accept = trustedCallback(urls.orderAcceptedUrl, origin, "accept", order.token);
      result.reject = trustedCallback(urls.orderRejectedUrl, origin, "reject", order.token);
    }
    if (order.expeditionType === "delivery" && order.delivery?.riderPickupTime) {
      if (urls?.orderPreparedUrl)
        result.ready = trustedCallback(urls.orderPreparedUrl, origin, "ready", order.token);
    } else if (urls?.orderPickedUpUrl) {
      result.picked_up = trustedCallback(urls.orderPickedUpUrl, origin, "picked_up", order.token);
    }
  } catch {
    throw new InvalidDispatch();
  }
  return result;
}

export async function receiveOrder(
  context: TenantContext,
  config: Integration,
  vendor: Vendor,
  body: unknown,
) {
  const parsed = dispatchSchema.safeParse(body);
  if (!parsed.success) throw new InvalidDispatch();
  const input = parsed.data;
  if (
    context.tenantId !== vendor.tenantId ||
    input.platformRestaurant.id !== vendor.platformRestaurantId ||
    (vendor.platformKey &&
      input.localInfo?.platformKey &&
      vendor.platformKey !== input.localInfo.platformKey)
  ) {
    throw new InvalidDispatch();
  }

  const key =
    "pedidosya:" +
    createHash("sha256")
      .update(JSON.stringify([vendor.remoteId, input.token]))
      .digest("hex");
  return withTenantTransaction(context, async (tx) => {
    // Concurrent redeliveries must not allocate a second cart, counter or print job.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
    const repository = new OrderRepository(tx, context);
    const existing = await repository.findByIdempotencyKey(key);
    if (existing) {
      if (
        existing.source !== "pedidosya" ||
        existing.locationId !== vendor.locationId ||
        existing.pedidosYa?.code !== input.code
      )
        throw new InvalidDispatch();
      return existing.id;
    }
    const [store] = await tx
      .select({ currency: tenants.defaultCurrency })
      .from(tenants)
      .innerJoin(tenantSettings, eq(tenantSettings.tenantId, tenants.id))
      .innerJoin(tenantLocations, eq(tenantLocations.tenantId, tenants.id))
      .where(
        and(
          eq(tenants.id, context.tenantId),
          eq(tenants.status, "active"),
          eq(tenants.preset, "gastronomy"),
          eq(tenantSettings.pedidosYaEnabled, true),
          eq(tenantLocations.id, vendor.locationId),
          eq(tenantLocations.status, "active"),
          eq(tenantLocations.isPrimary, true),
        ),
      )
      .for("share");
    if (!store) throw new InvalidDispatch();

    const info = orderInfo(input, vendor.printVia);
    const data: PedidosYaOrder = {
      info,
      remoteId: vendor.remoteId,
      platformRestaurantId: vendor.platformRestaurantId,
      callbacks: callbacks(input, vendor, config.origin),
      reserved: {},
    };
    const lines = await mapProducts(tx, context.tenantId, input);
    if (lines.some((l) => !l.itemId && !l.comboId)) info.stockWarning = true;
    // Platform amounts are immutable. Never reapply markup, even if the local menu changed.
    const [cart] = await tx
      .insert(carts)
      .values({
        tenantId: context.tenantId,
        locationId: vendor.locationId,
        currency: store.currency,
        status: "validated",
        expiresAt: new Date(),
        subtotal: centsToMoney(lines.reduce((sum, line) => sum + moneyToCents(line.lineTotal), 0)),
        discountTotal: input.price.discountAmountTotal ?? "0.00",
        total: input.price.grandTotal,
      })
      .returning();
    const customer = input.customer;
    const { order } = await repository.createFromCartSnapshot({
      cart: { ...cart, lines },
      source: "pedidosya",
      tender: "pedidosya",
      pedidosYa: data,
      customer: {
        name: [customer?.firstName, customer?.lastName].filter(Boolean).join(" ") || "PedidosYa",
        ...(info.delivery === "vendor" && customer?.mobilePhone
          ? { phone: customer.mobilePhone }
          : {}),
      },
      paymentStatus: input.payment.status,
      notes: input.comments?.customerComment || undefined,
      pickupPin: null,
      estimatedReadyAt: info.promisedAt ? new Date(info.promisedAt) : null,
      estimatedWaitMinutes: null,
      scheduledFor: info.preOrder && info.promisedAt ? new Date(info.promisedAt) : null,
      idempotencyKey: key,
    });
    if (vendor.flow === "indirect") {
      await reserveStock(tx, order, data, false);
      await tx
        .update(tenantOrders)
        .set({ pedidosYa: data })
        .where(and(eq(tenantOrders.tenantId, context.tenantId), eq(tenantOrders.id, order.id)));
    }
    await recordOrderChange(tx, context, order, "order.created", vendor.flow === "indirect");
    return order.id;
  });
}
