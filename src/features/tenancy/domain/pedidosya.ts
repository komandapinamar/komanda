import { centsToMoney, moneyToCents } from "@/features/cart/domain/cart.rules";

export type MenuProduct = {
  id: string;
  name: string;
  category: string;
  currency: string;
  price: string;
  active: boolean;
};

export function pedidosYaPrice(price: string, markup: number) {
  return centsToMoney(Math.round(moneyToCents(price) * (100 + markup) / 100));
}
