import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gt, inArray, sql } from "drizzle-orm";
import {
  carts,
  catalogItems,
  comboItems,
  orderEvents,
  orderLineOptions,
  orderLines,
  paymentAttempts,
  tenantOrders,
} from "@/db/schema";
import type { TenantTransaction } from "@/db/tenant-transaction";
import { CartRepository } from "@/features/cart/infrastructure/cart.repository";
import { DiscountRepository } from "@/features/discounts/infrastructure/discount.repository";
import { OrderConflictError } from "@/features/orders/application/order-errors";
import type {
  FulfillmentStatus,
  PaymentStatus,
} from "@/features/orders/domain/order.rules";
import type { TenantContext } from "@/lib/tenant-context/types";
import { redactSensitiveData } from "@/lib/observability/request-context";

type StoredCart = NonNullable<Awaited<ReturnType<CartRepository["find"]>>>;
type OrderRecord = typeof tenantOrders.$inferSelect;
type OrderLineRecord = typeof orderLines.$inferSelect;
type OrderLineOptionRecord = typeof orderLineOptions.$inferSelect;

export type OrderSource = "mercadopago_webhook" | "admin_direct" | "storefront_cash";

type OrderPayment =
  | { source: "mercadopago_webhook"; tender: "mercadopago" }
  | { source: "admin_direct"; tender: "cash" }
  | { source: "storefront_cash"; tender: "cash" };

export type OrderView = {
  id: string;
  tenantId: string;
  locationId: string;
  cartId: string;
  paymentAttemptId: string | null;
  purchaseNumber: string;
  fulfillmentStatus: FulfillmentStatus;
  paymentStatus: PaymentStatus;
  tender: OrderRecord["tender"];
  source: OrderSource;
  customer: Record<string, unknown>;
  notes: string | null;
  lines: Array<{
    id: string;
    sourceItemId: string | null;
    sourceComboId: string | null;
    itemType: "unit" | "weighted";
    name: string;
    quantity: number;
    unitPrice: string;
    lineTotal: string;
    imageUrl: string | null;
    note: string | null;
    options: Array<{
      id: string;
      addonGroupId: string | null;
      addonOptionId: string | null;
      name: string;
      priceDelta: string;
      quantity: number;
    }>;
  }>;
  subtotal: string;
  discountTotal: string;
  total: string;
  discountSnapshot?: {
    discountId: string;
    code: string;
    name: string;
    discountType: string;
    discountValue: string;
    amountDeducted: string;
  } | null;
  currency: string;
  pickupPin?: string | null;
  estimatedWaitMinutes?: number | null;
  estimatedReadyAt?: string | null;
  scheduledFor?: string | null;
  paymentExpiresAt?: string | null;
  version: number;
  approvedAt: string | null;
  deliveredAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type OrderEventView = {
  id: string;
  orderId: string;
  sequence: string;
  eventType: string;
  fromStatus: string | null;
  toStatus: string | null;
  metadata: Record<string, unknown>;
  occurredAt: string;
};

function actorUserId(context: TenantContext) {
  return context.actor.kind === "user" ? context.actor.userId : null;
}

function dateToIso(value: Date | null) {
  return value ? value.toISOString() : null;
}

function serializeOrder(
  order: OrderRecord,
  lines: OrderLineRecord[],
  optionsByLine: ReadonlyMap<string, OrderLineOptionRecord[]>,
): OrderView {
  return {
    id: order.id,
    tenantId: order.tenantId,
    locationId: order.locationId,
    cartId: order.cartId,
    paymentAttemptId: order.paymentAttemptId,
    purchaseNumber: order.purchaseNumber.toString(),
    fulfillmentStatus: order.fulfillmentStatus,
    paymentStatus: order.paymentStatus,
    tender: order.tender,
    source: order.source,
    customer: order.customerSnapshot,
    notes: order.notes,
    lines: lines.map((line) => ({
      id: line.id,
      sourceItemId: line.sourceItemId,
      sourceComboId: line.sourceComboId,
      itemType: (line.itemType as "unit" | "weighted") ?? "unit",
      name: line.name,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      lineTotal: line.lineTotal,
      imageUrl: line.imageUrl,
      note: line.note,
      options: (optionsByLine.get(line.id) ?? [])
        .map((option) => ({
          id: option.id,
          addonGroupId: option.addonGroupId,
          addonOptionId: option.addonOptionId,
          name: option.name,
          priceDelta: option.priceDelta,
          quantity: option.quantity,
        })),
    })),
    subtotal: order.subtotal,
    discountTotal: order.discountTotal,
    total: order.total,
    discountSnapshot: order.discountSnapshot ?? null,
    currency: order.currency,
    pickupPin: order.pickupPin ?? null,
    estimatedWaitMinutes: order.estimatedWaitMinutes ?? null,
    estimatedReadyAt: dateToIso(order.estimatedReadyAt),
    scheduledFor: dateToIso(order.scheduledFor),
    paymentExpiresAt: dateToIso(order.paymentExpiresAt),
    version: order.version,
    approvedAt: dateToIso(order.approvedAt),
    deliveredAt: dateToIso(order.deliveredAt),
    createdAt: order.createdAt.toISOString(),
    updatedAt: order.updatedAt.toISOString(),
  };
}

function serializeEvent(event: typeof orderEvents.$inferSelect): OrderEventView {
  return {
    id: event.id,
    orderId: event.orderId,
    sequence: event.sequence.toString(),
    eventType: event.eventType,
    fromStatus: event.fromStatus,
    toStatus: event.toStatus,
    metadata: event.metadata,
    occurredAt: event.occurredAt.toISOString(),
  };
}

export class OrderRepository {
  constructor(
    private readonly transaction: TenantTransaction,
    private readonly context: TenantContext,
  ) {}

  private get tenantId() {
    return this.context.tenantId;
  }

  private async nextCounter(counterType: string) {
    const result = await this.transaction.execute<{ current_value: string }>(sql`
      insert into tenant_counters (tenant_id, counter_type, current_value)
      values (${this.tenantId}::uuid, ${counterType}, 1)
      on conflict (tenant_id, counter_type)
      do update set current_value = tenant_counters.current_value + 1,
                    updated_at = now()
      returning current_value
    `);
    const row = result.rows[0];
    if (!row) throw new Error(`Failed to allocate ${counterType}.`);
    return BigInt(row.current_value);
  }

  async loadCart(cartId: string) {
    return new CartRepository(this.transaction, this.tenantId).find(cartId);
  }

  async loadPaymentAttempt(paymentAttemptId: string) {
    const [attempt] = await this.transaction
      .select()
      .from(paymentAttempts)
      .where(
        and(
          eq(paymentAttempts.tenantId, this.tenantId),
          eq(paymentAttempts.id, paymentAttemptId),
        ),
      )
      .limit(1);
    return attempt ?? null;
  }

  async findById(orderId: string) {
    const [order] = await this.transaction
      .select()
      .from(tenantOrders)
      .where(
        and(eq(tenantOrders.tenantId, this.tenantId), eq(tenantOrders.id, orderId)),
      )
      .limit(1);
    if (!order) return null;
    return this.hydrate(order);
  }

  async findByIdempotencyKey(idempotencyKey: string) {
    const [order] = await this.transaction
      .select()
      .from(tenantOrders)
      .where(
        and(
          eq(tenantOrders.tenantId, this.tenantId),
          eq(tenantOrders.idempotencyKey, idempotencyKey),
        ),
      )
      .limit(1);
    if (!order) return null;
    return this.hydrate(order);
  }

  async list(input: {
    status?: FulfillmentStatus;
    scope?: "kitchen" | "all";
    paymentStatus?: PaymentStatus | string;
    cursor?: string | null;
    limit?: number;
  }) {
    const limit = input.limit ?? 50;
    const conditions = [eq(tenantOrders.tenantId, this.tenantId)];

    if (input.scope === "kitchen") {
      conditions.push(eq(tenantOrders.paymentStatus, "paid"));
      if (input.status) {
        conditions.push(eq(tenantOrders.fulfillmentStatus, input.status));
        conditions.push(
          inArray(tenantOrders.fulfillmentStatus, ["approved", "preparing"]),
        );
      } else {
        conditions.push(
          inArray(tenantOrders.fulfillmentStatus, ["approved", "preparing"]),
        );
      }
    } else {
      if (input.paymentStatus) {
        conditions.push(
          eq(tenantOrders.paymentStatus, input.paymentStatus as PaymentStatus),
        );
      }
      if (input.status) {
        conditions.push(eq(tenantOrders.fulfillmentStatus, input.status));
      } else {
        conditions.push(
          inArray(tenantOrders.fulfillmentStatus, [
            "approved",
            "preparing",
            "ready",
          ]),
        );
      }
    }

    if (input.cursor) {
      conditions.push(sql`${tenantOrders.createdAt} < ${new Date(input.cursor)}`);
    }

    const orderByClause =
      input.scope === "kitchen"
        ? [asc(tenantOrders.createdAt), asc(tenantOrders.id)]
        : [desc(tenantOrders.createdAt), desc(tenantOrders.id)];

    const rows = await this.transaction
      .select()
      .from(tenantOrders)
      .where(and(...conditions))
      .orderBy(...orderByClause)
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    const orders = await this.hydrateMany(page);
    const last = page.at(-1);
    return {
      data: orders,
      nextCursor: rows.length > limit && last ? last.createdAt.toISOString() : null,
    };
  }

  async createFromCartSnapshot(input: OrderPayment & {
    cart: StoredCart;
    paymentStatus: PaymentStatus;
    customer: Record<string, unknown>;
    notes?: string;
    idempotencyKey: string;
    paymentAttemptId?: string | null;
    approvedAt?: Date | null;
    pickupPin?: string | null;
    estimatedWaitMinutes?: number | null;
    estimatedReadyAt?: Date | null;
    scheduledFor?: Date | null;
    paymentExpiresAt?: Date | null;
  }) {
    const existing = await this.findByIdempotencyKey(input.idempotencyKey);
    if (existing) {
      return { order: existing, created: false };
    }

    const [cartCheck] = await this.transaction
      .select({ status: carts.status, version: carts.version })
      .from(carts)
      .where(
        and(eq(carts.tenantId, this.tenantId), eq(carts.id, input.cart.id)),
      )
      .limit(1)
      .for("update");
    if (!cartCheck || cartCheck.status === "converted" || cartCheck.version !== input.cart.version) {
      throw new OrderConflictError("Cart is already converted to an order.");
    }

    const now = new Date();
    const purchaseNumber = await this.nextCounter("purchase_number");

    const readyAtCheckout = this.context.tenantPreset === "express_retail" &&
      input.source === "admin_direct" && input.tender === "cash" && input.paymentStatus === "paid";
    const [activeOrdersRow] = readyAtCheckout ? [] : await this.transaction
      .select({ count: sql<number>`count(*)::int` })
      .from(tenantOrders)
      .where(
        and(
          eq(tenantOrders.tenantId, this.tenantId),
          eq(tenantOrders.locationId, input.cart.locationId),
          sql`${tenantOrders.fulfillmentStatus} in ('approved', 'preparing')`,
        ),
      );
    const activeCount = Number(activeOrdersRow?.count ?? 0);
    const basePrepMinutes = 15;
    const queueBufferMinutes = activeCount * 3;
    const estimatedWaitMinutes =
      input.estimatedWaitMinutes !== undefined
        ? input.estimatedWaitMinutes
        : basePrepMinutes + queueBufferMinutes;
    const estimatedReadyAt =
      input.estimatedReadyAt !== undefined
        ? input.estimatedReadyAt
        : input.scheduledFor
          ? input.scheduledFor
          : new Date(now.getTime() + (estimatedWaitMinutes ?? 15) * 60 * 1000);
    const pickupPin =
      input.pickupPin !== undefined
        ? input.pickupPin
        : Math.floor(1000 + Math.random() * 9000).toString();

    const [order] = await this.transaction
      .insert(tenantOrders)
      .values({
        tenantId: this.tenantId,
        locationId: input.cart.locationId,
        cartId: input.cart.id,
        paymentAttemptId: input.paymentAttemptId ?? null,
        purchaseNumber,
        source: input.source,
        fulfillmentStatus: readyAtCheckout ? "ready" : "approved",
        paymentStatus: input.paymentStatus,
        tender: input.tender,
        customerSnapshot: input.customer,
        notes: input.notes,
        subtotal: input.cart.subtotal,
        discountTotal: input.cart.discountTotal,
        total: input.cart.total,
        discountSnapshot:
          input.cart.appliedDiscountCodeId && input.cart.discountMetadata
            ? {
                discountId: input.cart.appliedDiscountCodeId,
                code: input.cart.discountMetadata.code,
                name: input.cart.discountMetadata.name,
                discountType: input.cart.discountMetadata.discountType,
                discountValue: input.cart.discountMetadata.discountValue,
                amountDeducted: input.cart.discountTotal,
              }
            : null,
        pickupPin,
        estimatedWaitMinutes: readyAtCheckout ? 0 : estimatedWaitMinutes,
        estimatedReadyAt: readyAtCheckout ? now : estimatedReadyAt,
        scheduledFor: input.scheduledFor ?? null,
        paymentExpiresAt: input.paymentExpiresAt ?? null,
        currency: input.cart.currency,
        idempotencyKey: input.idempotencyKey,
        approvedAt: input.approvedAt ?? now,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    if (!order) throw new Error("Failed to create order.");

    const quantities = new Map<string, { quantity: number; name: string }>();
    const combos = new Map<string, number>();
    const addUnits = (id: string, units: number, name: string) => {
      quantities.set(id, { quantity: (quantities.get(id)?.quantity ?? 0) + units, name });
    };
    for (const line of input.cart.lines) {
      if (line.itemId && line.itemType !== "weighted") addUnits(line.itemId, line.quantity, line.nameSnapshot);
      if (line.comboId) combos.set(line.comboId, (combos.get(line.comboId) ?? 0) + line.quantity);
    }
    if (combos.size) {
      const parts = await this.transaction.select({
        comboId: comboItems.comboId,
        itemId: comboItems.itemId,
        units: comboItems.quantity,
        name: catalogItems.name,
      }).from(comboItems)
        .innerJoin(catalogItems, and(
          eq(catalogItems.tenantId, comboItems.tenantId),
          eq(catalogItems.id, comboItems.itemId),
        ))
        .where(and(
          eq(comboItems.tenantId, this.tenantId),
          inArray(comboItems.comboId, [...combos.keys()]),
          eq(catalogItems.itemType, "unit"),
        ));
      for (const part of parts) addUnits(part.itemId, combos.get(part.comboId)! * part.units, part.name);
    }
    // Lock tracked products in a stable order. Two lines may represent the
    // same product with different add-ons and must consume the combined stock.
    if (quantities.size) {
      const tracked = await this.transaction
        .select({ id: catalogItems.id, stock: catalogItems.stockQuantity })
        .from(catalogItems)
        .where(and(
          eq(catalogItems.tenantId, this.tenantId),
          inArray(catalogItems.id, [...quantities.keys()]),
          eq(catalogItems.trackStock, true),
        ))
        .orderBy(asc(catalogItems.id))
        .for("update");
      if (tracked.length) {
        const changes = tracked.map(({ id, stock }) => {
          const { name, quantity } = quantities.get(id)!;
          if (stock < quantity) throw new OrderConflictError(`INSUFFICIENT_STOCK: ${name}`);
          return sql`when ${id}::uuid then ${quantity}::int`;
        });
        await this.transaction.update(catalogItems).set({
          stockQuantity: sql`${catalogItems.stockQuantity} - (case ${catalogItems.id} ${sql.join(changes, sql` `)} end)`,
          updatedAt: now,
        }).where(and(
          eq(catalogItems.tenantId, this.tenantId),
          inArray(catalogItems.id, tracked.map(({ id }) => id)),
        ));
      }
    }

    const lines = input.cart.lines.map((line) => ({
      id: randomUUID(),
      tenantId: this.tenantId,
      orderId: order.id,
      sourceItemId: line.itemId,
      sourceComboId: line.comboId,
      itemType: line.itemType,
      name: line.nameSnapshot,
      quantity: line.quantity,
      unitPrice: line.unitPriceSnapshot,
      lineTotal: line.lineTotal,
      imageUrl: line.imageUrlSnapshot,
      note: line.note,
    }));
    if (lines.length) await this.transaction.insert(orderLines).values(lines);
    const options = input.cart.lines.flatMap((line, index) =>
      line.options.map((option) => ({
        tenantId: this.tenantId,
        orderLineId: lines[index].id,
        addonGroupId: option.addonGroupId,
        addonOptionId: option.addonOptionId,
        name: option.nameSnapshot,
        priceDelta: option.priceDeltaSnapshot,
        quantity: option.quantity,
      })),
    );
    if (options.length) await this.transaction.insert(orderLineOptions).values(options);

    await this.transaction
      .update(carts)
      .set({ status: "converted", updatedAt: now })
      .where(and(eq(carts.tenantId, this.tenantId), eq(carts.id, input.cart.id)));

    if (
      input.cart.appliedDiscountCodeId &&
      Number(input.cart.discountTotal) > 0
    ) {
      const discountRepo = new DiscountRepository(this.transaction, this.tenantId);
      await discountRepo.recordRedemption({
        orderId: order.id,
        cartId: input.cart.id,
        discountId: input.cart.appliedDiscountCodeId,
        amountDeducted: input.cart.discountTotal,
        codeSnapshot: input.cart.discountMetadata?.code ?? "DISCOUNT",
      });
    }

    const hydrated = await this.hydrate(order);
    await this.appendEvent({
      orderId: order.id,
      eventType: "order.created",
      toStatus: order.fulfillmentStatus,
      metadata: {
        source: input.source,
        paymentStatus: input.paymentStatus,
      },
    });
    return { order: hydrated, created: true };
  }

  async transition(input: {
    orderId: string;
    expectedVersion: number;
    nextStatus: FulfillmentStatus;
    paymentStatus?: PaymentStatus;
    clearDelivery?: boolean;
  }) {
    const updateValues: Record<string, unknown> = {
      fulfillmentStatus: input.nextStatus,
      deliveredAt: input.nextStatus === "delivered" ? new Date() : input.clearDelivery ? null : undefined,
      version: sql`${tenantOrders.version} + 1`,
      updatedAt: new Date(),
    };
    if (input.paymentStatus) {
      updateValues.paymentStatus = input.paymentStatus;
    }

    const [updated] = await this.transaction
      .update(tenantOrders)
      .set(updateValues)
      .where(
        and(
          eq(tenantOrders.tenantId, this.tenantId),
          eq(tenantOrders.id, input.orderId),
          eq(tenantOrders.version, input.expectedVersion),
        ),
      )
      .returning();
    return updated ?? null;
  }

  async updatePaymentStatus(input: {
    orderId: string;
    paymentStatus: PaymentStatus;
  }) {
    const [updated] = await this.transaction
      .update(tenantOrders)
      .set({
        paymentStatus: input.paymentStatus,
        version: sql`${tenantOrders.version} + 1`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(tenantOrders.tenantId, this.tenantId),
          eq(tenantOrders.id, input.orderId),
        ),
      )
      .returning();
    return updated ?? null;
  }

  async appendTransitionEvent(input: {
    orderId: string;
    fromStatus: FulfillmentStatus | null;
    toStatus: FulfillmentStatus;
    reason?: string;
    revertedSequence?: string;
  }) {
    return this.appendEvent({
      orderId: input.orderId,
      eventType: "order.transitioned",
      fromStatus: input.fromStatus,
      toStatus: input.toStatus,
      metadata: {
        ...(input.reason ? { reason: input.reason } : {}),
        ...(input.revertedSequence ? { revertedSequence: input.revertedSequence } : {}),
      },
    });
  }

  async listEventsAfter(sequence: bigint, limit = 100) {
    const rows = await this.transaction
      .select()
      .from(orderEvents)
      .where(
        and(
          eq(orderEvents.tenantId, this.tenantId),
          gt(orderEvents.sequence, sequence),
        ),
      )
      .orderBy(asc(orderEvents.sequence))
      .limit(limit);
    return rows.map(serializeEvent);
  }

  async currentEventSequence() {
    const result = await this.transaction.execute<{ current_value: string }>(sql`
      select current_value
      from tenant_counters
      where tenant_id = ${this.tenantId}::uuid
        and counter_type = 'order_event_sequence'
    `);
    const row = result.rows[0];
    return row ? BigInt(row.current_value) : BigInt(0);
  }

  private async hydrate(order: OrderRecord) {
    const [result] = await this.hydrateMany([order]);
    return result;
  }

  private async hydrateMany(orders: OrderRecord[]) {
    if (orders.length === 0) return [];
    const lines = await this.transaction
      .select()
      .from(orderLines)
      .where(
        and(
          eq(orderLines.tenantId, this.tenantId),
          inArray(orderLines.orderId, orders.map(({ id }) => id)),
        ),
      )
      .orderBy(asc(orderLines.createdAt));
    const lineIds = lines.map(({ id }) => id);
    const options = lineIds.length
      ? await this.transaction
          .select()
          .from(orderLineOptions)
          .where(
            and(
              eq(orderLineOptions.tenantId, this.tenantId),
              inArray(orderLineOptions.orderLineId, lineIds),
            ),
          )
      : [];
    const linesByOrder = Map.groupBy(lines, (line) => line.orderId);
    const optionsByLine = Map.groupBy(options, (option) => option.orderLineId);
    return orders.map((order) =>
      serializeOrder(order, linesByOrder.get(order.id) ?? [], optionsByLine),
    );
  }

  private async appendEvent(input: {
    orderId: string;
    eventType: string;
    fromStatus?: string | null;
    toStatus?: string | null;
    metadata?: Record<string, unknown>;
  }) {
    const sequence = await this.nextCounter("order_event_sequence");
    const [event] = await this.transaction
      .insert(orderEvents)
      .values({
        tenantId: this.tenantId,
        orderId: input.orderId,
        sequence,
        eventType: input.eventType,
        fromStatus: input.fromStatus,
        toStatus: input.toStatus,
        actorUserId: actorUserId(this.context),
        metadata: redactSensitiveData(input.metadata ?? {}) as Record<string, unknown>,
      })
      .returning();
    if (!event) throw new Error("Failed to append order event.");
    return serializeEvent(event);
  }
}
