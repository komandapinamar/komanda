import type { FulfillmentStatus, PaymentStatus } from "./order.rules";

export type OrderChange = {
  sequence: string;
  fromStatus: string | null;
  toStatus: string | null;
  revertedSequence: string | null;
  reason: string | null;
  occurredAt: string;
};

type RevertTarget = { sequence: string; toStatus: "approved" | "preparing" | "ready" };

export function revertTarget(
  order: { fulfillmentStatus: FulfillmentStatus; paymentStatus: PaymentStatus },
  changes: OrderChange[],
): RevertTarget | null {
  if (order.paymentStatus !== "paid" || order.fulfillmentStatus === "cancelled") return null;

  // Only unmatched forward steps can be undone. A correction never becomes a new step.
  const steps: (RevertTarget & { result: string })[] = [];
  for (const { fromStatus: from, toStatus: to, sequence, revertedSequence } of changes) {
    if (!from || from === to) continue;
    const last = steps.at(-1);
    if (last && last.result !== from) return null;
    if (revertedSequence) {
      if (!last || last.sequence !== revertedSequence || last.toStatus !== to) return null;
      steps.pop();
    } else if (
      (from === "approved" && (to === "ready" || to === "preparing")) ||
      (from === "preparing" && to === "ready") ||
      (from === "ready" && to === "delivered")
    ) {
      steps.push({ sequence, toStatus: from, result: to });
    } else {
      return null;
    }
  }
  const last = steps.at(-1);
  return last && last.result === order.fulfillmentStatus
    ? { sequence: last.sequence, toStatus: last.toStatus }
    : null;
}
