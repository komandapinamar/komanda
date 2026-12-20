import { describe, expect, it } from "vitest";
import { pedidosYaPrice } from "@/features/tenancy/domain/pedidosya";
import { assertPedidosYaTestDatabase } from "../fixtures/pedidosya-database.mjs";

describe("PedidosYa database safeguards", () => {
  const local = {
    KOMANDA_ENV: "test",
    DATABASE_URL: "postgresql://runtime@127.0.0.1:5432/komanda_test",
    DATABASE_DIRECT_URL: "postgresql://owner@127.0.0.1:5432/komanda_test",
  };

  it("permits separate roles on the same isolated database", () => {
    expect(() => assertPedidosYaTestDatabase(local)).not.toThrow();
  });

  it.each([
    { KOMANDA_ENV: "prod" },
    { DATABASE_DIRECT_URL: undefined },
    { DATABASE_DIRECT_URL: "postgresql://127.0.0.1:5432/another_test" },
    { DATABASE_URL: "postgresql://127.0.0.1:5432/komanda" },
    { DATABASE_URL: "postgresql://database.example.test/komanda_test" },
    { DATABASE_URL: local.DATABASE_URL + "?host=database.example.test" },
    { DATABASE_DIRECT_URL: local.DATABASE_DIRECT_URL + "?database=production" },
  ])("refuses unsafe test settings %#", (changes) => {
    expect(() => assertPedidosYaTestDatabase({ ...local, ...changes })).toThrow();
  });
});

it.each([
  ["123.45", 0, "123.45"],
  ["1000.00", 25, "1250.00"],
  ["0.05", 10, "0.06"],
  ["9999999999.99", 100, "19999999999.98"],
] as const)("aplica el recargo a %s al %i%%", (price, markup, expected) => {
  expect(pedidosYaPrice(price, markup)).toBe(expected);
});
