import { and, asc, eq, inArray, sql } from "drizzle-orm";
import {
  addonGroups,
  addonOptions,
  cartLineOptions,
  cartLines,
  carts,
  catalogCombos,
  catalogItems,
  comboAddonGroups,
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

  async loadSelection(
    kind: "item" | "combo",
    id: string,
  ): Promise<CartSelectionCatalog | null> {
    if (kind === "combo") {
      return (
        (await this.loadComboSelection(id)) ?? (await this.loadItemSelection(id))
      );
    }
    return (
      (await this.loadItemSelection(id)) ?? (await this.loadComboSelection(id))
    );
  }

  private async loadComboSelection(
    id: string,
  ): Promise<CartSelectionCatalog | null> {
    const [row] = await this.transaction
      .select({ resource: catalogCombos, media: mediaAssets })
      .from(catalogCombos)
      .leftJoin(
        mediaAssets,
        and(
          eq(mediaAssets.tenantId, catalogCombos.tenantId),
          eq(mediaAssets.id, catalogCombos.imageAssetId),
        ),
      )
      .where(
        and(eq(catalogCombos.tenantId, this.tenantId), eq(catalogCombos.id, id)),
      )
      .limit(1);
    if (!row) return null;
    const components = await this.transaction
      .select({
        status: catalogItems.status,
        imageUrl: mediaAssets.publicUrl,
        mediaStatus: mediaAssets.status,
      })
      .from(comboItems)
      .innerJoin(
        catalogItems,
        and(
          eq(catalogItems.tenantId, comboItems.tenantId),
          eq(catalogItems.id, comboItems.itemId),
        ),
      )
      .leftJoin(
        mediaAssets,
        and(
          eq(mediaAssets.tenantId, catalogItems.tenantId),
          eq(mediaAssets.id, catalogItems.imageAssetId),
        ),
      )
      .where(
        and(eq(comboItems.tenantId, this.tenantId), eq(comboItems.comboId, id)),
      )
      .orderBy(asc(comboItems.sortOrder));
    const fallbackComponentImage =
      components.find(
        (comp) => comp.mediaStatus === "ready" && Boolean(comp.imageUrl),
      )?.imageUrl ?? null;
    const groupLinks = await this.transaction
      .select()
      .from(comboAddonGroups)
      .where(
        and(
          eq(comboAddonGroups.tenantId, this.tenantId),
          eq(comboAddonGroups.comboId, id),
        ),
      );
    return {
      kind: "combo",
      id: row.resource.id,
      name: row.resource.name,
      itemType: "unit",
      status:
        components.length > 0 &&
        components.every(({ status }) => status === "active")
          ? row.resource.status
          : ("unavailable" as const),
      price: row.resource.price,
      currency: row.resource.currency,
      imageUrl:
        row.media?.status === "ready"
          ? row.media.publicUrl
          : fallbackComponentImage,
      categoryId: row.resource.categoryId ?? null,
      addonGroups: await this.loadAddonGroups(
        groupLinks.map(({ addonGroupId }) => addonGroupId),
      ),
    } satisfies CartSelectionCatalog;
  }

  private async loadItemSelection(
    id: string,
  ): Promise<CartSelectionCatalog | null> {
    const [row] = await this.transaction
      .select({ resource: catalogItems, media: mediaAssets })
      .from(catalogItems)
      .leftJoin(
        mediaAssets,
        and(
          eq(mediaAssets.tenantId, catalogItems.tenantId),
          eq(mediaAssets.id, catalogItems.imageAssetId),
        ),
      )
      .where(and(eq(catalogItems.tenantId, this.tenantId), eq(catalogItems.id, id)))
      .limit(1);
    if (!row) return null;
    const joins = await this.transaction
      .select()
      .from(itemAddonGroups)
      .where(
        and(
          eq(itemAddonGroups.tenantId, this.tenantId),
          eq(itemAddonGroups.itemId, id),
        ),
      );
    return {
      kind: "item",
      id: row.resource.id,
      name: row.resource.name,
      itemType: row.resource.itemType ?? "unit",
      status: row.resource.status,
      price: row.resource.price,
      currency: row.resource.currency,
      imageUrl: row.media?.status === "ready" ? row.media.publicUrl : null,
      categoryId: row.resource.categoryId ?? null,
      addonGroups: await this.loadAddonGroups(
        joins.map(({ addonGroupId }) => addonGroupId),
      ),
    } satisfies CartSelectionCatalog;
  }

  private async loadAddonGroups(
    groupIds: string[],
  ): Promise<CartSelectionCatalog["addonGroups"]> {
    const [groups, options] = await Promise.all([
      groupIds.length
        ? this.transaction
            .select()
            .from(addonGroups)
            .where(
              and(
                eq(addonGroups.tenantId, this.tenantId),
                inArray(addonGroups.id, groupIds),
                eq(addonGroups.status, "active"),
              ),
            )
        : [],
      groupIds.length
        ? this.transaction
            .select()
            .from(addonOptions)
            .where(
              and(
                eq(addonOptions.tenantId, this.tenantId),
                inArray(addonOptions.groupId, groupIds),
                eq(addonOptions.status, "active"),
              ),
            )
        : [],
    ]);
    return groups.map((group) => ({
      id: group.id,
      minSelected: group.minSelected,
      maxSelected: group.maxSelected,
      options: options
        .filter(({ groupId }) => groupId === group.id)
        .map((option) => ({
          id: option.id,
          name: option.name,
          priceDelta: option.priceDelta,
        })),
    }));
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
    for (const line of input.lines) {
      const [created] = await this.transaction
        .insert(cartLines)
        .values({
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
        })
        .returning({ id: cartLines.id });
      if (line.options.length > 0) {
        await this.transaction.insert(cartLineOptions).values(
          line.options.map((option) => ({
            tenantId: this.tenantId,
            cartLineId: created!.id,
            addonGroupId: option.groupId,
            addonOptionId: option.optionId,
            nameSnapshot: option.name,
            priceDeltaSnapshot: option.priceDelta,
          })),
        );
      }
    }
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
      .select()
      .from(cartLines)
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
    return {
      ...cart,
      lines: lines.map((line) => ({
        ...line,
        options: options.filter(({ cartLineId }) => cartLineId === line.id),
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
