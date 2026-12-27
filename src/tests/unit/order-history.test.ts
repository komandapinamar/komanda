import { describe, expect, it } from "vitest";
import { revertTarget, type OrderChange } from "@/features/orders/domain/order-history";

const step = (sequence: string, fromStatus: string, toStatus: string, revertedSequence: string | null = null): OrderChange =>
  ({ sequence, fromStatus, toStatus, revertedSequence, occurredAt: "", reason: null });

describe("order history", () => {
  const ready = { fulfillmentStatus: "ready", paymentStatus: "paid" } as const;
  const preparing = step("1", "approved", "preparing");
  const done = step("2", "preparing", "ready");

  it("preserves the real path and permits a fresh forward step after a correction", () => {
    const steps = [preparing, done, step("3", "ready", "preparing", "2")];
    expect(revertTarget({ ...ready, fulfillmentStatus: "preparing" }, steps)).toEqual({ sequence: "1", toStatus: "approved" });
    expect(revertTarget(ready, [...steps, step("4", "preparing", "ready")])).toEqual({ sequence: "4", toStatus: "preparing" });
  });

  it.each(["refunded", "verification_required", "failed", "pending"] as const)("locks %s payments", paymentStatus => {
    expect(revertTarget({ ...ready, paymentStatus }, [done])).toBeNull();
  });

  it("does not guess a state or reopen a cancellation", () => {
    expect(revertTarget(ready, [])).toBeNull();
    expect(revertTarget(ready, [preparing])).toBeNull();
    expect(revertTarget(ready, [step("2", "cancelled", "ready")])).toBeNull();
    expect(revertTarget({ ...ready, fulfillmentStatus: "cancelled" }, [step("3", "ready", "cancelled")])).toBeNull();
    expect(revertTarget(ready, [done, step("3", "ready", "preparing", "7")])).toBeNull();
  });
});
