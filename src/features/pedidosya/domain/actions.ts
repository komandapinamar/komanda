import { OrderTransitionError, type FulfillmentStatus } from "@/features/orders/domain/order.rules";
import { rejectReasons, type PendingAction, type PedidosYaOrder, type RejectReason } from "./types";

type Decision = { fulfillmentStatus: string; preparationMinutes?: number; reason?: string };

export function planAction(
  data: PedidosYaOrder,
  status: FulfillmentStatus,
  request: Decision,
  now: Date,
): PendingAction {
  if (data.action) throw new OrderTransitionError("Ya hay una acción pendiente.");
  const base = { id: crypto.randomUUID(), startedAt: now.toISOString(), attempts: 0 };
  const target = request.fulfillmentStatus;
  if (status === "awaiting_acceptance") {
    if (data.info.expiresAt && Date.parse(data.info.expiresAt) <= now.getTime()) {
      throw new OrderTransitionError("Venció el plazo de PedidosYa.");
    }
    if (target === "preparing" && !request.reason) {
      const promised = data.info.promisedAt && Date.parse(data.info.promisedAt);
      const estimated = now.getTime() + (request.preparationMinutes ?? 20) * 60_000;
      const respectPromise =
        data.info.preOrder || data.info.delivery === "rider" || request.preparationMinutes == null;
      const when = respectPromise && promised && promised > now.getTime() ? promised : estimated;
      return { ...base, type: "accept", acceptanceTime: new Date(when).toISOString() };
    }
    if (
      target === "cancelled" &&
      request.preparationMinutes == null &&
      rejectReasons.includes(request.reason as RejectReason)
    ) {
      return { ...base, type: "reject", reason: request.reason as RejectReason };
    }
  }
  if (!request.reason && request.preparationMinutes == null) {
    if (status === "preparing" && target === "ready") return { ...base, type: "ready" };
    if (status === "ready" && target === "delivered") return { ...base, type: "picked_up" };
  }
  throw new OrderTransitionError("Transición de PedidosYa inválida.");
}
