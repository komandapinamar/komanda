import { expect, it } from "vitest";
import { pedidosYaPrice } from "@/features/tenancy/domain/pedidosya";

it.each([
  ["123.45", 0, "123.45"],
  ["1000.00", 25, "1250.00"],
  ["0.05", 10, "0.06"],
  ["9999999999.99", 100, "19999999999.98"],
] as const)("aplica el recargo a %s al %i%%", (price, markup, expected) => {
  expect(pedidosYaPrice(price, markup)).toBe(expected);
});
