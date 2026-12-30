import { describe, expect, it } from "vitest";
import { kitchenSnapshot, type KitchenSample } from "@/features/orders/domain/kitchen-pace";

const order = (minutes: number, ago: number | null, productId = "pizza"): KitchenSample => ({
  productId, elapsedSeconds: minutes * 60, readySecondsAgo: ago === null ? null : ago * 60,
});

describe("public kitchen pace", () => {
  const fast = [order(8, 15), order(10, 3), order(6, 7)];

  it("requires three recent, consistently quick completions and a fresh last order", () => {
    expect(kitchenSnapshot(fast)).toEqual({ items: { pizza: "fast" } });
    expect(kitchenSnapshot(fast.slice(1))).toEqual({ items: {} });
    expect(kitchenSnapshot([...fast.slice(1), order(6, 31)])).toEqual({ items: {} });
    expect(kitchenSnapshot([order(5, 11), order(7, 13), order(8, 22)])).toEqual({ items: {} });
    expect(kitchenSnapshot([...fast, order(11, 1)])).toEqual({ items: {} });
    expect(kitchenSnapshot([...fast, order(24, 21)])).toEqual({ items: { pizza: "fast" } });
  });

  it("lets an aging queue override even a streak of quick orders", () => {
    expect(kitchenSnapshot([...fast, order(9, null)]).items.pizza).toBe("fast");
    expect(kitchenSnapshot([...fast, order(10, null)]).items.pizza).toBeUndefined();
    expect(kitchenSnapshot([...fast, order(21, null)]).items.pizza).toBeUndefined();
    expect(kitchenSnapshot([...fast, order(21, null), order(20, null)]).items.pizza).toBe("delayed");
  });

  it("warns for repeated long waits and clears the warning when the latest order recovers", () => {
    const slow = [order(20, 2), order(7, 6), order(22, 9)];
    expect(kitchenSnapshot(slow).items.pizza).toBe("delayed");
    expect(kitchenSnapshot([order(30, 1), order(8, 2), order(6, 3)]).items).toEqual({});
    expect(kitchenSnapshot([order(12, 1), ...slow]).items).toEqual({});
    expect(kitchenSnapshot([order(22, null), order(24, null)]).items.pizza).toBe("delayed");
  });

  it("keeps products separate, ignores invalid timestamps and never exposes individual observations", () => {
    expect(kitchenSnapshot([
      ...fast, order(20, null, "combo"), order(25, null, "combo"),
      order(-1, 0, "agua"), order(8, -1, "agua"), order(0, 0, "agua"), order(4, 2, "agua"),
    ])).toEqual({ items: { pizza: "fast", combo: "delayed" } });
  });
});
