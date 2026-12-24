import { describe, expect, it } from "vitest";

import { cartLinesToSnapshots } from "@/features/shop/cart/context/cart.context";
import type { CartLine } from "@/types/types";

const soda = { id: "soda", name: "Coca", description: null, priceDelta: 0 };
const paid = { id: "cheddar", name: "Cheddar", description: null, priceDelta: 3000 };

function line(selectedOptions: (typeof soda)[]): CartLine {
  return {
    quantity: 2,
    item: {
      documentId: "combo",
      name: "Combo",
      price: 17500,
      basePrice: 17500,
      description: null,
      image: "",
      category: null,
      combos: null,
      selectedOptionIds: selectedOptions.map((opt) => opt.id),
      selectedOptions,
    },
  } as CartLine;
}

const summary = (lines: ReturnType<typeof cartLinesToSnapshots>) =>
  lines.map((l) => [l.quantity, l.optionIds]);

describe("cartLinesToSnapshots", () => {
  it("applies free choices to every unit", () => {
    expect(summary(cartLinesToSnapshots([line([soda])]))).toEqual([[2, ["soda"]]]);
  });

  it("charges paid add-ons once and keeps free choices on the other units", () => {
    expect(summary(cartLinesToSnapshots([line([soda, paid])]))).toEqual([
      [1, ["soda", "cheddar"]],
      [1, ["soda"]],
    ]);
  });
});
