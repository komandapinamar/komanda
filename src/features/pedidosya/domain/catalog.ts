import { pedidosYaPrice, type MenuProduct } from "@/features/tenancy/domain/pedidosya";

type Choice = { id: string; name: string; price: string; active: boolean };
type Group = {
  id: string;
  name: string;
  minimum: number;
  maximum: number;
  options: Choice[];
};

export type Product = MenuProduct & {
  description?: string | null;
  imageUrl?: string | null;
  categoryId: string;
  groups: Group[];
};

function title(name: string) {
  return { default: name.slice(0, 300) };
}

function references(rows: { id: string }[], type: string) {
  return Object.fromEntries(rows.map(({ id }, index) => [id, { id, type, order: index + 1 }]));
}

export function buildCatalog(products: Product[], markup: number) {
  const items: Record<string, Record<string, unknown>> = {};
  const categories = new Map<string, { name: string; products: Product[] }>();
  for (const product of products) {
    const { id, categoryId, groups, imageUrl } = product;
    const category = categories.get(categoryId) ?? { name: product.category, products: [] };
    category.products.push(product);
    categories.set(categoryId, category);
    const imageId = "image-" + id;
    const includeImage = imageUrl?.startsWith("https://");
    if (includeImage) items[imageId] = { id: imageId, type: "Image", url: imageUrl };
    const toppings = groups.filter((g) => g.options.length && g.maximum > 0);
    items[id] = {
      id,
      type: "Product",
      title: title(product.name),
      active: product.active,
      price: pedidosYaPrice(product.price, markup),
      ...(product.description ? { description: { default: product.description } } : {}),
      ...(includeImage ? { images: references([{ id: imageId }], "Image") } : {}),
      ...(toppings.length ? { toppings: references(toppings, "Topping") } : {}),
    };
    for (const group of toppings) {
      items[group.id] = {
        id: group.id,
        type: "Topping",
        title: title(group.name),
        quantity: { minimum: group.minimum, maximum: group.maximum },
        products: references(group.options, "Product"),
      };
      for (const option of group.options) {
        items[option.id] = {
          id: option.id,
          type: "Product",
          title: title(option.name),
          price: pedidosYaPrice(option.price, markup),
          active: option.active,
        };
      }
    }
  }
  let order = 0;
  for (const [id, category] of categories) {
    items[id] = {
      id,
      type: "Category",
      title: title(category.name),
      products: references(category.products, "Product"),
      order: ++order,
    };
  }
  items.delivery = {
    id: "delivery",
    type: "Menu",
    menuType: "DELIVERY",
    title: title("PedidosYa"),
    products: references(products, "Product"),
  };
  return { items };
}
