import { processOrderAction, queueOrderAction } from "@/features/pedidosya/application/order-actions";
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
    preparationMinutes: z.number().int().min(5).max(120).optional(),
    reason: z.string().trim().min(1).optional(),
  })
  .strict();

export class TransitionOrderService {
  async transition(input: {
    context: TenantContext;
    orderId: string;
    expectedVersion: number;
    body: unknown;
  }) {
    const request = transitionOrderSchema.parse(input.body);
    const result = await withTenantTransaction(input.context, async (transaction) => {
      const repository = new OrderRepository(transaction, input.context);
      const current = await repository.findById(input.orderId);
      if (!current) {
        throw new OrderNotFoundError("Order not found.");
      }

      if (current.source === "pedidosya") {
        return queueOrderAction(transaction, input.context, current, input.expectedVersion, request);
      }
      if (request.preparationMinutes !== undefined) {
        throw new OrderTransitionError("Los minutos de preparación son exclusivos de PedidosYa.");
      }

      const nextStatus = request.fulfillmentStatus as FulfillmentStatus;
      assertFulfillmentTransition(
        current.fulfillmentStatus,
        nextStatus,
        current.source,
      );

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

      if (nextStatus === "delivered" && current.pickupPin) {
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
      });
      const order = await repository.findById(input.orderId);
      if (!order) {
        throw new OrderNotFoundError("Order not found.");
      }
      await appendAuditEvent(transaction, input.context, {
        action: "order.transition",
        resourceType: "order",
        resourceId: order.id,
        outcome: "allowed",
        metadata: {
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
          fromStatus: current.fulfillmentStatus,
          toStatus: nextStatus,
          paymentStatus: order.paymentStatus,
          version: order.version,
          ...(request.reason ? { reason: request.reason } : {}),
        },
      });
      const customer = (order.customer ?? {}) as Record<string, unknown>;
      if (
        nextStatus === "ready" && order.paymentStatus === "paid" &&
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
    return result.pedidosYa?.pendingAction
      ? processOrderAction(input.context, result.id)
      : result;
  }
}
