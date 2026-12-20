export type MenuProduct = {
  id: string;
  name: string;
  category: string;
  currency: string;
  price: string;
};

export function pedidosYaPrice(price: string, markup: number) {
  const cents = Math.round(Number(price) * 100);
  return (Math.round((cents * (100 + markup)) / 100) / 100).toFixed(2);
}
