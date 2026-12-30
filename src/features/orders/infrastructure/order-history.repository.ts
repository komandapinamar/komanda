import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { orderEvents, tenantOrders as orders } from "@/db/schema";
import type { TenantTransaction } from "@/db/tenant-transaction";
import type { FulfillmentStatus } from "../domain/order.rules";
import type { OrderChange } from "../domain/order-history";

export class OrderHistoryRepository {
  constructor(
    private readonly transaction: TenantTransaction,
    private readonly tenantId: string,
  ) {}

  async recent(input: {
    q?: string;
    status?: FulfillmentStatus;
    cursor?: { time: string; id: string };
  }) {
    const limit = 25;
    const conditions = [eq(orders.tenantId, this.tenantId)];
    if (input.status) conditions.push(eq(orders.fulfillmentStatus, input.status));
    const customerName = sql<string>`coalesce(${orders.customerSnapshot}->>'name', '')`;
    if (input.q) {
      const number = input.q.replace(/^#/, "");
      conditions.push(sql`(position(lower(${input.q}) in lower(${customerName})) > 0
        or ${orders.purchaseNumber}::text = ${number})`);
    }
    // Match Date's millisecond precision and break ties by id across pages.
    const time = sql`date_trunc('milliseconds', ${orders.updatedAt})`;
    if (input.cursor) {
      conditions.push(sql`(${time}, ${orders.id}) < (${input.cursor.time}::timestamptz, ${input.cursor.id}::uuid)`);
    }
    const rows = await this.transaction.select({
      id: orders.id, purchaseNumber: orders.purchaseNumber, customerName,
      fulfillmentStatus: orders.fulfillmentStatus, paymentStatus: orders.paymentStatus,
      total: orders.total, currency: orders.currency, version: orders.version, updatedAt: orders.updatedAt,
    }).from(orders).where(and(...conditions)).orderBy(desc(time), desc(orders.id)).limit(limit + 1);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      page,
      nextCursor: rows.length > limit && last ? last.updatedAt.toISOString() + "|" + last.id : null,
    };
  }

  async changes(ids: string[]) {
    const grouped = new Map<string, OrderChange[]>();
    if (!ids.length) return grouped;
    const rows = await this.transaction.select({
      orderId: orderEvents.orderId, sequence: orderEvents.sequence, occurredAt: orderEvents.occurredAt,
      fromStatus: orderEvents.fromStatus, toStatus: orderEvents.toStatus, metadata: orderEvents.metadata,
    }).from(orderEvents).where(and(
      eq(orderEvents.tenantId, this.tenantId),
      inArray(orderEvents.orderId, ids),
      inArray(orderEvents.eventType, ["order.created", "order.transitioned"]),
    )).orderBy(asc(orderEvents.sequence));
    for (const row of rows) {
      if (row.fromStatus === row.toStatus) continue;
      const changes = grouped.get(row.orderId) ?? [];
      changes.push({
        sequence: row.sequence.toString(), occurredAt: row.occurredAt.toISOString(),
        fromStatus: row.fromStatus, toStatus: row.toStatus,
        reason: typeof row.metadata.reason === "string" ? row.metadata.reason : null,
        revertedSequence: typeof row.metadata.revertedSequence === "string" ? row.metadata.revertedSequence : null,
      });
      grouped.set(row.orderId, changes);
    }
    return grouped;
  }
}
