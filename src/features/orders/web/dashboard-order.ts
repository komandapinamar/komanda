import type { OrderView } from "../infrastructure/order.repository";
import type { AdminDashboardOrder, CustomerInfo } from "@/types/types";

export function toDashboardOrder(order: OrderView): AdminDashboardOrder {
  return {
    id: order.id,
    purchaseNumber: String(order.purchaseNumber),
    status: order.fulfillmentStatus,
    paymentStatus: order.paymentStatus,
    customer: (order.customer ?? { name: "Cliente" }) as CustomerInfo,
    notes: order.notes,
    source: order.source,
    lines: order.lines.map((line) => ({
      id: line.id,
      name: line.name,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      lineTotal: line.lineTotal,
      note: line.note,
      options: line.options.map((opt) => ({
        name: opt.name,
        priceDelta: opt.priceDelta,
        quantity: opt.quantity,
      })),
    })),
    subtotal: order.subtotal,
    discountTotal: order.discountTotal,
    total: order.total,
    currency: order.currency,
    tender: order.tender ?? null,
    pickupPin: order.pickupPin ?? null,
    scheduledFor: order.scheduledFor ?? null,
    paymentExpiresAt: order.paymentExpiresAt ?? null,
    approvedAt: order.approvedAt,
    deliveredAt: order.deliveredAt,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    version: order.version,
  };
}

function newer(current: AdminDashboardOrder | undefined, incoming: AdminDashboardOrder) {
  return !current || (incoming.version ?? 0) > (current.version ?? 0) ? incoming : current;
}

export function mergeOrder(current: AdminDashboardOrder[], incoming: AdminDashboardOrder) {
  const previous = current.find(({ id }) => id === incoming.id);
  if (newer(previous, incoming) === previous) return current;
  return [incoming, ...current.filter(({ id }) => id !== incoming.id)]
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

export function reconcileSnapshot(current: AdminDashboardOrder[], snapshot: AdminDashboardOrder[]) {
  const byId = new Map(current.map((order) => [order.id, order]));
  return snapshot.map((order) => newer(byId.get(order.id), order));
}
