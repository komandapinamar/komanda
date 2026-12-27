import { describe, expect, it } from "vitest";
import { computeDisplayTotals } from "@/app/(shop)/checkout/pay/page";
import type { OfficialCart } from "@/types/types";

describe("Story 3.1: Checkout Discount Summary", () => {
  const baseCart: OfficialCart = {
    id: "cart-123",
    currency: "ARS",
    items: [
      {
        documentId: "item-1",
        quantity: 2,
        name: "Hamburguesa Doble",
        unitPrice: 5000,
        lineTotal: 10000,
        image: "",
        available: true,
      },
    ],
    subtotal: 10000,
    discountTotal: 0,
    total: 10000,
    version: 1,
  };

  it("keeps the regular price when no discount is active", () => {
    expect(computeDisplayTotals(baseCart, "cash")).toEqual({
      discountTotal: 0,
      total: 10000,
      suppressedCouponCode: null,
    });
  });

  it("includes the savings of an active coupon in the displayed total", () => {
    const discountedCart: OfficialCart = {
      ...baseCart,
      discountTotal: 2000,
      total: 8000,
      appliedDiscount: {
        code: "VERANO20",
        name: "Promo Verano",
        discountType: "percentage",
        discountValue: "20.00",
      },
    };

    expect(computeDisplayTotals(discountedCart, "cash")).toEqual({
      discountTotal: 2000,
      total: 8000,
      suppressedCouponCode: null,
    });
  });
});
