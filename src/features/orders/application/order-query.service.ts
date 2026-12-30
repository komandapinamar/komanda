import { readSnapshot, withTenantTransaction } from "@/db/tenant-transaction";
import { z } from "zod";
import { revertTarget } from "../domain/order-history";
import { OrderHistoryRepository } from "../infrastructure/order-history.repository";
import {
  validPaymentStatuses,
  visibleOrderStatuses,
  type FulfillmentStatus,
  type PaymentStatus,
} from "@/features/orders/domain/order.rules";
import { OrderRepository } from "@/features/orders/infrastructure/order.repository";
import type { TenantContext } from "@/lib/tenant-context/types";
import { OrderNotFoundError, OrderValidationError } from "./order-errors";

export class OrderQueryService {
  async history(context: TenantContext, params: URLSearchParams) {
    const q = z.string().trim().max(100).parse(params.get("q") ?? "");
    const status = params.get("status");
    const cursor = params.get("cursor");
    const position = cursor
      ? z.tuple([z.iso.datetime(), z.uuid()]).parse(cursor.split("|"))
      : null;
    return withTenantTransaction(context, async (transaction) => {
      const repository = new OrderHistoryRepository(transaction, context.tenantId);
      const { page, nextCursor } = await repository.recent({
        q, status: status ? parseStatus(status) : undefined,
        cursor: position ? { time: position[0], id: position[1] } : undefined,
      });
      const history = await repository.changes(page.map(order => order.id));
      return {
        data: page.map(order => {
          const changes = history.get(order.id) ?? [];
          return {
            ...order, purchaseNumber: order.purchaseNumber.toString(), updatedAt: order.updatedAt.toISOString(),
            changes, revert: revertTarget(order, changes),
          };
        }),
        nextCursor,
      };
    });
  }

  async list(input: {
    context: TenantContext;
    status?: string | null;
    cursor?: string | null;
    scope?: string | null;
    paymentStatus?: string | null;
    limit?: number;
  }) {
    const status = input.status ? parseStatus(input.status) : undefined;
    const scope = parseScope(input.scope);
    const paymentStatus = parsePaymentStatus(input.paymentStatus);
    if (input.cursor && Number.isNaN(new Date(input.cursor).getTime())) {
      throw new OrderValidationError("Invalid cursor.");
    }
    return withTenantTransaction(input.context, (transaction) =>
      new OrderRepository(transaction, input.context).list({
        status,
        scope,
        paymentStatus,
        cursor: input.cursor,
        limit: input.limit,
      }),
    );
  }

  async snapshot(context: TenantContext) {
    return withTenantTransaction(context, async (transaction) => {
      const orders = new OrderRepository(transaction, context);
      const eventCursor = (await orders.currentEventSequence()).toString();
      const page = await orders.list({});
      return { ...page, eventCursor };
    }, readSnapshot);
  }

  async get(context: TenantContext, orderId: string) {
    return withTenantTransaction(context, async (transaction) => {
      const order = await new OrderRepository(transaction, context).findById(orderId);
      if (!order) throw new OrderNotFoundError("Order not found.");
      return order;
    });
  }

  async eventsAfter(input: { context: TenantContext; lastEventId?: string | null }) {
    const sequence = parseSequence(input.lastEventId);
    return withTenantTransaction(input.context, (transaction) =>
      new OrderRepository(transaction, input.context).listEventsAfter(sequence),
    );
  }

  async eventsHead(input: { context: TenantContext }) {
    return withTenantTransaction(input.context, (transaction) =>
      new OrderRepository(transaction, input.context).currentEventSequence(),
    );
  }
}

function parseStatus(value: string): FulfillmentStatus {
  const allowed = visibleOrderStatuses();
  if (!allowed.includes(value as FulfillmentStatus)) {
    throw new OrderValidationError("Invalid order status.");
  }
  return value as FulfillmentStatus;
}

function parseScope(value: string | null | undefined): "kitchen" | "all" | undefined {
  if (!value) return undefined;
  if (value !== "kitchen" && value !== "all") {
    throw new OrderValidationError("Invalid scope.");
  }
  return value;
}

function parsePaymentStatus(value: string | null | undefined): PaymentStatus | undefined {
  if (!value) return undefined;
  const allowed = validPaymentStatuses();
  if (!allowed.includes(value as PaymentStatus)) {
    throw new OrderValidationError("Invalid payment status.");
  }
  return value as PaymentStatus;
}

function parseSequence(value: string | null | undefined) {
  if (!value) return BigInt(0);
  if (!/^\d+$/.test(value)) {
    throw new OrderValidationError("Invalid event cursor.");
  }
  return BigInt(value);
}
