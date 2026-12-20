import type { TenantTransaction } from "@/db/tenant-transaction";
import { CatalogRepository } from "@/features/catalog/infrastructure/catalog.repository";
import type { Product } from "../domain/catalog";
import type { MenuProduct } from "@/features/tenancy/domain/pedidosya";

export async function menuProducts(
  tx: TenantTransaction,
  tenantId: string,
  currency: string,
): Promise<Product[]> {
  const repository = new CatalogRepository(tx, tenantId);
  const categories = (await repository.listCategories()).filter(
    (c) => c.status === "active" && !c.archivedAt,
  );
  const items = await repository.listItemsWithMedia();
  const combos = await repository.listCombosWithItems();
  const groups = await repository.listAddonGroupsWithOptions();
  const choices = new Map(
    groups
      .filter((g) => g.status === "active" && !g.archivedAt)
      .map((g) => [
        g.id,
        {
          id: g.id,
          name: g.name,
          minimum: g.minSelected,
          maximum: g.maxSelected,
          options: g.options
            .filter((o) => !o.archivedAt)
            .map((o) => ({
              id: o.id,
              name: o.name,
              price: o.priceDelta,
              active: o.status === "active",
            })),
        },
      ]),
  );
  const byItem = new Map(items.map((i) => [i.id, i]));
  function available(id: string, count: number) {
    const item = byItem.get(id);
    return (
      item?.status === "active" &&
      !item.archivedAt &&
      item.itemType === "unit" &&
      (!item.trackStock || item.stockQuantity >= count)
    );
  }
  const products: Product[] = [];
  const resources = Map.groupBy([...items, ...combos], (resource) => resource.categoryId);
  for (const category of categories) {
    for (const resource of resources.get(category.id) ?? []) {
      if (
        resource.currency !== currency ||
        resource.archivedAt ||
        resource.status === "archived" ||
        resource.status === "draft"
      )
        continue;
      if ("itemType" in resource && resource.itemType === "weighted") continue;
      const selected =
        "addonGroupIds" in resource
          ? resource.addonGroupIds.flatMap((id) => choices.get(id) ?? [])
          : [];
      const inStock =
        "items" in resource
          ? resource.items.length > 0 &&
            resource.items.every((i) => available(i.itemId, i.quantity))
          : available(resource.id, 1);
      products.push({
        id: resource.id,
        name: resource.name,
        price: resource.price,
        currency,
        category: category.name,
        categoryId: category.id,
        imageUrl: resource.imageUrl,
        description: resource.description,
        groups: selected,
        active:
          resource.status === "active" &&
          inStock &&
          selected.every((g) => g.minimum <= g.options.filter((o) => o.active).length),
      });
    }
  }
  return products;
}

export async function previewProducts(
  tx: TenantTransaction,
  tenantId: string,
  currency: string,
): Promise<MenuProduct[]> {
  const products = await menuProducts(tx, tenantId, currency);
  return products.map(({ id, name, category, currency, price, active }) => ({
    id,
    name,
    category,
    currency,
    price,
    active,
  }));
}
