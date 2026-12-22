import { mediaUrl } from "@/features/catalog/domain/published-media";
import { randomUUID } from "node:crypto";
import { and, asc, eq, getTableColumns, inArray, sql } from "drizzle-orm";
import {
  addonGroups,
  addonOptions,
  cartLineOptions,
  cartLines,
  carts,
  catalogCategories,
  catalogCombos,
  catalogItems,
  comboItems,
  itemAddonGroups,
  mediaAssets,
} from "@/db/schema";
import type { TenantTransaction } from "@/db/tenant-transaction";

export type CartSelectionCatalog = {
  kind: "item" | "combo";
  id: string;
  name: string;
  itemType: "unit" | "weighted";
  status: "draft" | "active" | "unavailable" | "archived";
  price: string;
  currency: string;
  imageUrl: string | null;
  categoryId?: string | null;
  trackedItems?: Array<{ itemId: string; units: number; available: number }>;
  addonGroups: Array<{
    id: string;
    minSelected: number;
    maxSelected: number;
    options: Array<{ id: string; name: string; priceDelta: string }>;
  }>;
};

export class CartRepository {
  constructor(
    private readonly transaction: TenantTransaction,
    private readonly tenantId: string,
  ) {}

  async loadSelection(kind: "item" | "combo", resourceId: string) {
    const [selection] = await this.loadSelections([{ kind, resourceId }]);
    return selection;
  }

  async loadSelections(
    selections: ReadonlyArray<{ kind: "item" | "combo"; resourceId: string }>,
    { publishedOnly = false } = {},
  ) {
    const itemIds = new Set<string>();
    const comboIds = new Set<string>();
    for (const { kind, resourceId } of selections) {
      (kind === "item" ? itemIds : comboIds).add(resourceId);
    }
    const items = await this.loadItems([...itemIds], publishedOnly);
    // Older clients can send combos as items (or vice versa). Resolve the
    // fallback for the entire batch, including repeated lines with add-ons.
    for (const id of itemIds) if (!items.has(id)) comboIds.add(id);
    const combos = await this.loadCombos([...comboIds], publishedOnly);
    const missing = [...comboIds].filter((id) => !combos.has(id) && !itemIds.has(id));
    for (const [id, item] of await this.loadItems(missing, publishedOnly)) {
      items.set(id, item);
    }
    return selections.map(({ kind, resourceId }) =>
      (kind === "item" ? items : combos).get(resourceId)
        ?? (kind === "item" ? combos : items).get(resourceId) ?? null,
    );
  }

  private async loadCombos(ids: string[], publishedOnly: boolean) {
    const result = new Map<string, CartSelectionCatalog>();
    if (!ids.length) return result;
    const rows = await this.transaction
      .select({ resource: catalogCombos, media: mediaAssets })
      .from(catalogCombos)
      .innerJoin(catalogCategories, and(
        eq(catalogCategories.tenantId, catalogCombos.tenantId),
        eq(catalogCategories.id, catalogCombos.categoryId),
      ))
      .leftJoin(mediaAssets, and(
        eq(mediaAssets.tenantId, catalogCombos.tenantId),
        eq(mediaAssets.id, catalogCombos.imageAssetId),
      ))
      .where(and(
        eq(catalogCombos.tenantId, this.tenantId),
        inArray(catalogCombos.id, ids),
        publishedOnly ? eq(catalogCategories.status, "active") : undefined,
      ));
    if (!rows.length) return result;
    const components = await this.transaction
      .select({
        comboId: comboItems.comboId,
        itemId: comboItems.itemId,
        units: comboItems.quantity,
        tracked: catalogItems.trackStock,
        stock: catalogItems.stockQuantity,
        itemType: catalogItems.itemType,
        status: catalogItems.status,
        media: mediaAssets,
      })
      .from(comboItems)
      .innerJoin(catalogItems, and(
        eq(catalogItems.tenantId, comboItems.tenantId),
        eq(catalogItems.id, comboItems.itemId),
      ))
      .leftJoin(mediaAssets, and(
        eq(mediaAssets.tenantId, catalogItems.tenantId),
        eq(mediaAssets.id, catalogItems.imageAssetId),
      ))
      .where(and(eq(comboItems.tenantId, this.tenantId), inArray(comboItems.comboId, ids)))
      .orderBy(asc(comboItems.sortOrder));
    const byCombo = Map.groupBy(components, (component) => component.comboId);
    for (const { resource, media } of rows) {
      const parts = byCombo.get(resource.id) ?? [];
      const fallback = parts.find((part) => part.media?.status === "ready")?.media;
      result.set(resource.id, {
        kind: "combo",
        id: resource.id,
        name: resource.name,
        itemType: "unit",
        status: parts.length && parts.every(({ status }) => status === "active")
          ? resource.status : "unavailable",
        price: resource.price,
        currency: resource.currency,
        imageUrl: media?.status === "ready" ? mediaUrl(media) : fallback ? mediaUrl(fallback) : null,
        categoryId: resource.categoryId,
        trackedItems: parts.flatMap((part) => part.tracked && part.itemType === "unit"
          ? [{ itemId: part.itemId, units: part.units, available: part.stock }] : []),
        addonGroups: [],
      });
    }
    return result;
  }

  private async loadItems(ids: string[], publishedOnly: boolean) {
    const result = new Map<string, CartSelectionCatalog>();
    if (!ids.length) return result;
    const rows = await this.transaction
      .select({ resource: catalogItems, media: mediaAssets })
      .from(catalogItems)
      .innerJoin(catalogCategories, and(
        eq(catalogCategories.tenantId, catalogItems.tenantId),
        eq(catalogCategories.id, catalogItems.categoryId),
      ))
      .leftJoin(mediaAssets, and(
        eq(mediaAssets.tenantId, catalogItems.tenantId),
        eq(mediaAssets.id, catalogItems.imageAssetId),
      ))
      .where(and(
        eq(catalogItems.tenantId, this.tenantId),
        inArray(catalogItems.id, ids),
        publishedOnly ? eq(catalogCategories.status, "active") : undefined,
      ));
    if (!rows.length) return result;
    const groups = await this.transaction
      .select({
        itemId: itemAddonGroups.itemId,
        id: addonGroups.id,
        minSelected: addonGroups.minSelected,
        maxSelected: addonGroups.maxSelected,
      })
      .from(itemAddonGroups)
      .innerJoin(addonGroups, and(
        eq(addonGroups.tenantId, itemAddonGroups.tenantId),
        eq(addonGroups.id, itemAddonGroups.addonGroupId),
      ))
      .where(and(
        eq(itemAddonGroups.tenantId, this.tenantId),
        inArray(itemAddonGroups.itemId, ids),
        eq(addonGroups.status, "active"),
      ))
      .orderBy(asc(itemAddonGroups.sortOrder));
    const groupIds = [...new Set(groups.map(({ id }) => id))];
    const options = groupIds.length
      ? await this.transaction
          .select({
            groupId: addonOptions.groupId,
            id: addonOptions.id,
            name: addonOptions.name,
            priceDelta: addonOptions.priceDelta,
          })
          .from(addonOptions)
          .where(and(
            eq(addonOptions.tenantId, this.tenantId),
            inArray(addonOptions.groupId, groupIds),
            eq(addonOptions.status, "active"),
          ))
          .orderBy(asc(addonOptions.sortOrder))
      : [];
    const byGroup = Map.groupBy(options, (option) => option.groupId);
    const byItem = Map.groupBy(groups, (group) => group.itemId);
    for (const { resource, media } of rows) {
      result.set(resource.id, {
        kind: "item",
        id: resource.id,
        name: resource.name,
        itemType: resource.itemType ?? "unit",
        status: resource.status,
        trackedItems: resource.trackStock && resource.itemType === "unit"
          ? [{ itemId: resource.id, units: 1, available: resource.stockQuantity }] : [],
        price: resource.price,
        currency: resource.currency,
        imageUrl: media?.status === "ready" ? mediaUrl(media) : null,
        categoryId: resource.categoryId,
        addonGroups: (byItem.get(resource.id) ?? []).map(({ id, minSelected, maxSelected }) => ({
          id, minSelected, maxSelected, options: byGroup.get(id) ?? [],
        })),
      });
    }
    return result;
  }

  async create(input: {
    locationId: string;
    currency: string;
    subtotal: string;
    total: string;
    discountTotal?: string;
    appliedDiscountCodeId?: string | null;
    discountMetadata?: {
      code: string;
      name: string;
      discountType: string;
      discountValue: string;
      savingsAmount: string;
      tenderRestriction?: string;
    } | null;
    expiresAt: Date;
    lines: Array<{
      kind: "item" | "combo";
      resourceId: string;
      itemType?: "unit" | "weighted";
      quantity: number;
      name: string;
      unitPrice: string;
      lineTotal: string;
      imageUrl: string | null;
      note?: string;
      options: Array<{
        groupId: string;
        optionId: string;
        name: string;
        priceDelta: string;
      }>;
    }>;
  }) {
    const [cart] = await this.transaction
      .insert(carts)
      .values({
        tenantId: this.tenantId,
        locationId: input.locationId,
        status: "validated",
        currency: input.currency,
        subtotal: input.subtotal,
        discountTotal: input.discountTotal ?? "0",
        total: input.total,
        appliedDiscountCodeId: input.appliedDiscountCodeId ?? null,
        discountMetadata: input.discountMetadata ?? null,
        verifiedAt: new Date(),
        expiresAt: input.expiresAt,
      })
      .returning();
    const lines = input.lines.map((line) => ({
      id: randomUUID(),
      tenantId: this.tenantId,
      cartId: cart!.id,
      itemId: line.kind === "item" ? line.resourceId : null,
      comboId: line.kind === "combo" ? line.resourceId : null,
      itemType: line.itemType ?? "unit",
      quantity: line.quantity,
      nameSnapshot: line.name,
      unitPriceSnapshot: line.unitPrice,
      lineTotal: line.lineTotal,
      imageUrlSnapshot: line.imageUrl,
      note: line.note,
    }));
    if (lines.length) await this.transaction.insert(cartLines).values(lines);
    const options = input.lines.flatMap((line, i) =>
      line.options.map((option) => ({
        tenantId: this.tenantId,
        cartLineId: lines[i].id,
        addonGroupId: option.groupId,
        addonOptionId: option.optionId,
        nameSnapshot: option.name,
        priceDeltaSnapshot: option.priceDelta,
      })),
    );
    if (options.length) await this.transaction.insert(cartLineOptions).values(options);
    return this.find(cart!.id);
  }

  async find(cartId: string) {
    const [cart] = await this.transaction
      .select()
      .from(carts)
      .where(and(eq(carts.tenantId, this.tenantId), eq(carts.id, cartId)))
      .limit(1);
    if (!cart) return null;
    const lines = await this.transaction
      .select({
        ...getTableColumns(cartLines),
        categoryId: sql<string | null>`coalesce(${catalogItems.categoryId}, ${catalogCombos.categoryId})`,
      })
      .from(cartLines)
      .leftJoin(catalogItems, and(
        eq(catalogItems.tenantId, cartLines.tenantId),
        eq(catalogItems.id, cartLines.itemId),
      ))
      .leftJoin(catalogCombos, and(
        eq(catalogCombos.tenantId, cartLines.tenantId),
        eq(catalogCombos.id, cartLines.comboId),
      ))
      .where(
        and(eq(cartLines.tenantId, this.tenantId), eq(cartLines.cartId, cartId)),
      )
      .orderBy(asc(cartLines.createdAt));
    const lineIds = lines.map(({ id }) => id);
    const options = lineIds.length
      ? await this.transaction
          .select()
          .from(cartLineOptions)
          .where(
            and(
              eq(cartLineOptions.tenantId, this.tenantId),
              inArray(cartLineOptions.cartLineId, lineIds),
            ),
          )
      : [];
    const byLine = Map.groupBy(options, (option) => option.cartLineId);
    return {
      ...cart,
      lines: lines.map((line) => ({
        ...line,
        options: byLine.get(line.id) ?? [],
      })),
    };
  }

  async applyDiscount(
    cartId: string,
    data: {
      discountTotal: string;
      total: string;
      appliedDiscountCodeId: string;
      discountMetadata: {
        code: string;
        name: string;
        discountType: string;
        discountValue: string;
        savingsAmount: string;
        tenderRestriction?: string;
      };
    },
  ) {
    const [updated] = await this.transaction
      .update(carts)
      .set({
        discountTotal: data.discountTotal,
        total: data.total,
        appliedDiscountCodeId: data.appliedDiscountCodeId,
        discountMetadata: data.discountMetadata,
        updatedAt: new Date(),
        version: sql`${carts.version} + 1`,
      })
      .where(and(eq(carts.tenantId, this.tenantId), eq(carts.id, cartId)))
      .returning();

    if (!updated) return null;
    return this.find(cartId);
  }

  async removeDiscount(cartId: string, restoredTotal: string) {
    const [updated] = await this.transaction
      .update(carts)
      .set({
        discountTotal: "0",
        total: restoredTotal,
        appliedDiscountCodeId: null,
        discountMetadata: null,
        updatedAt: new Date(),
        version: sql`${carts.version} + 1`,
      })
      .where(and(eq(carts.tenantId, this.tenantId), eq(carts.id, cartId)))
      .returning();

    if (!updated) return null;
    return this.find(cartId);
  }
}
