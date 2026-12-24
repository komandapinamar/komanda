import { describe, expect, it } from "vitest";

import { cartLinesToSnapshots } from "@/features/shop/cart/context/cart.context";

type CartLine = Parameters<typeof cartLinesToSnapshots>[0][number];

const line = (kind: "item" | "combo", priceDelta: number): CartLine => ({
  lineId: "line",
  quantity: 3,
  item: {
    documentId: "11111111-1111-4111-8111-111111111111",
    kind,
    name: "Producto",
    description: "",
    image: "",
    category: null,
    combos: [],
    price: 9500 + priceDelta,
    basePrice: 9500,
    selectedOptionIds: ["drink"],
    selectedOptionSummary: "Sprite",
    selectedOptions: [{ id: "drink", name: "Sprite", priceDelta }],
  },
});

describe("cart snapshot of add-ons with quantity above one", () => {
  it("keeps a free combo choice on every unit", () => {
    expect(cartLinesToSnapshots([line("combo", 0)])).toMatchObject([
      { quantity: 3, optionIds: ["drink"], note: "Sprite" },
    ]);
  });

  it.each([
    ["a priced combo option", line("combo", 500)],
    ["a product add-on", line("item", 0)],
  ])("still applies %s to one unit only", (_label, cartLine) => {
    expect(cartLinesToSnapshots([cartLine])).toMatchObject([
      { quantity: 1, optionIds: ["drink"] },
      { quantity: 2, optionIds: [] },
    ]);
  });
});
