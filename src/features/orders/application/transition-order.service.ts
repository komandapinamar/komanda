import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { withTenantTransaction } from "@/db/tenant-transaction";
import { cashRegisterMovements, cashShifts, outboxEvents } from "@/db/schema";
import {
  assertFulfillmentTransition,
  type FulfillmentStatus,
  OrderTransitionError,
} from "@/features/orders/domain/order.rules";
import { OrderRepository } from "@/features/orders/infrastructure/order.repository";
import { OrderHistoryRepository } from "../infrastructure/order-history.repository";
import { revertTarget } from "../domain/order-history";
import { DiscountRepository } from "@/features/discounts/infrastructure/discount.repository";
import { appendAuditEvent } from "@/lib/audit/audit.service";
import { appendOutboxEvent } from "@/lib/outbox/outbox.service";
import { normalizeWhatsAppRecipient } from "@/features/orders/domain/whatsapp-consent";
import type { TenantContext } from "@/lib/tenant-context/types";
import {
  InvalidPickupPinError,
  OrderConflictError,
  OrderNotFoundError,
} from "./order-errors";

export const transitionOrderSchema = z
  .object({
    fulfillmentStatus: z.enum(["preparing", "ready", "delivered", "cancelled"]),
    pickupPin: z.string().trim().optional(),
    reason: z.string().trim().min(1).optional(),
  })
  .strict();

const orderActionSchema = transitionOrderSchema.or(z.object({
  action: z.literal("revert"),
  sequence: z.string().regex(/^[1-9]\d{0,18}$/),
  reason: z.string().trim().min(1).max(200),
}).strict());

export class TransitionOrderService {
  async transition(input: {
    context: TenantContext;
    orderId: string;
    expectedVersion: number;
    body: unknown;
  }) {
    const request = orderActionSchema.parse(input.body);
    return withTenantTransaction(input.context, async (transaction) => {
      const repository = new OrderRepository(transaction, input.context);
      const current = await repository.findById(input.orderId);
      if (!current) {
        throw new OrderNotFoundError("Order not found.");
      }

      let nextStatus: FulfillmentStatus;
      const correction = "action" in request;
      if (correction) {
        if (current.version !== input.expectedVersion) throw new OrderConflictError("Stale order.");
        const history = new OrderHistoryRepository(transaction, input.context.tenantId);
        const changes = await history.changes([current.id]);
        const target = revertTarget(current, changes.get(current.id) ?? []);
        if (!target || target.sequence !== request.sequence) {
          throw new OrderConflictError("Transition is no longer reversible.");
        }
        nextStatus = target.toStatus;
      } else {
        nextStatus = request.fulfillmentStatus;
        assertFulfillmentTransition(current.fulfillmentStatus, nextStatus, current.source);
      }
      const reversal = correction ? { revertedSequence: request.sequence } : {};

      if (
        (current.source === "storefront_cash" || current.tender === "cash") &&
        current.paymentStatus !== "paid" &&
        nextStatus !== "cancelled"
      ) {
        throw new OrderTransitionError(
          "No se puede avanzar el pedido hasta confirmar su cobro en caja.",
        );
      }

      if (
        nextStatus === "cancelled" &&
        current.tender === "cash" &&
        current.paymentStatus === "paid" &&
        current.source !== "admin_direct"
      ) {
        throw new OrderConflictError(
          "Utilice el endpoint de devolución de efectivo (/refund-cash) para cancelar una orden cobrada.",
        );
      }

      if (
        nextStatus === "delivered" &&
        current.paymentStatus === "verification_required"
      ) {
        throw new OrderTransitionError(
          "No se puede entregar un pedido cuyo pago requiere verificación.",
        );
      }

      if (!correction && nextStatus === "delivered" && current.pickupPin) {
        if (request.pickupPin && request.pickupPin !== current.pickupPin) {
          throw new InvalidPickupPinError("El código PIN de retiro es inválido.");
        }
      }

      if (current.fulfillmentStatus === nextStatus) {
        return current;
      }

      const isManualCash =
        current.source === "admin_direct" &&
        current.tender === "cash" &&
        current.paymentStatus === "paid";
      const shouldRefundCash = nextStatus === "cancelled" && isManualCash;

      const updated = await repository.transition({
        orderId: input.orderId,
        expectedVersion: input.expectedVersion,
        nextStatus,
        ...(correction && current.fulfillmentStatus === "delivered" ? { clearDelivery: true } : {}),
        paymentStatus: shouldRefundCash ? "refunded" : undefined,
      });
      if (!updated) {
        throw new OrderConflictError("Order version is stale.");
      }

      if (shouldRefundCash) {
        const [openShift] = await transaction
          .select()
          .from(cashShifts)
          .where(
            and(
              eq(cashShifts.tenantId, input.context.tenantId),
              eq(cashShifts.status, "open"),
              eq(cashShifts.locationId, current.locationId),
            ),
          )
          .limit(1);

        try {
          await transaction.insert(cashRegisterMovements).values({
            tenantId: input.context.tenantId,
            locationId: current.locationId,
            shiftId: openShift?.id ?? null,
            orderId: current.id,
            type: "cancellation_withdrawal",
            amount: current.total,
            occurredAt: new Date(),
            recordedByUserId:
              input.context.actor.kind === "user"
                ? input.context.actor.userId
                : null,
            idempotencyKey: `cash_withdrawal:${current.id}`,
          });
        } catch (error: unknown) {
          if (
            error &&
            typeof error === "object" &&
            "code" in error &&
            (error as { code: string }).code === "23505"
          ) {
            throw new OrderConflictError(
              "Cancellation withdrawal already recorded for this order.",
            );
          }
          throw error;
        }
      }

      if (nextStatus === "cancelled" && current.discountSnapshot) {
        const discountRepo = new DiscountRepository(
          transaction,
          input.context.tenantId,
        );
        await discountRepo.markRedemptionCancelled(current.id);
      }

      await repository.appendTransitionEvent({
        orderId: input.orderId,
        fromStatus: current.fulfillmentStatus,
        toStatus: nextStatus,
        reason: request.reason,
        ...reversal,
      });
      const order = await repository.findById(input.orderId);
      if (!order) {
        throw new OrderNotFoundError("Order not found.");
      }
      await appendAuditEvent(transaction, input.context, {
        action: correction ? "order.revert" : "order.transition",
        resourceType: "order",
        resourceId: order.id,
        outcome: "allowed",
        metadata: {
          ...reversal,
          fromStatus: current.fulfillmentStatus,
          toStatus: nextStatus,
          ...(request.reason ? { reason: request.reason } : {}),
        },
      });
      await appendOutboxEvent(transaction, input.context, {
        aggregateType: "order",
        aggregateId: order.id,
        eventType: "order.transitioned",
        payload: {
          orderId: order.id,
          ...reversal,
          fromStatus: current.fulfillmentStatus,
          toStatus: nextStatus,
          paymentStatus: order.paymentStatus,
          version: order.version,
          ...(request.reason ? { reason: request.reason } : {}),
        },
      });
      const customer = (order.customer ?? {}) as Record<string, unknown>;
      if (
        !correction && nextStatus === "ready" && order.paymentStatus === "paid" &&
        (order.source === "storefront_cash" || order.source === "mercadopago_webhook") &&
        customer.whatsappReadyOptIn === true &&
        normalizeWhatsAppRecipient(typeof customer.phone === "string" ? customer.phone : null)
      ) {
        const [existing] = await transaction
          .select({ id: outboxEvents.id })
          .from(outboxEvents)
          .where(
            and(
              eq(outboxEvents.aggregateId, order.id),
              eq(outboxEvents.eventType, "order.whatsapp_ready"),
            ),
          )
          .limit(1);
        if (existing) return order;
        await appendOutboxEvent(transaction, input.context, {
          aggregateType: "order",
          aggregateId: order.id,
          eventType: "order.whatsapp_ready",
          payload: { orderId: order.id },
        });
      }
      return order;
    });
  }
}
