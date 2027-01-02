import { and, asc, count, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  addonGroups,
  addonOptions,
  catalogCategories,
  catalogCombos,
  catalogItems,
  comboItems,
  itemAddonGroups,
  mediaAssets,
  tenantEntitlementSnapshots,
} from "@/db/schema";
import type { TenantTransaction } from "@/db/tenant-transaction";

export class CatalogRepository {
  constructor(
    private readonly transaction: TenantTransaction,
    private readonly tenantId: string,
  ) {}

  async hasCatalogEntitlement() {
    const [snapshot] = await this.transaction
      .select({ entitlements: tenantEntitlementSnapshots.entitlements })
      .from(tenantEntitlementSnapshots)
      .where(
        and(
          eq(tenantEntitlementSnapshots.tenantId, this.tenantId),
          isNull(tenantEntitlementSnapshots.supersededAt),
        ),
      )
      .limit(1);
    return snapshot?.entitlements.catalog_management === true;
  }

  async reorder(entries: { id: string; version: number }[], categoryId?: string) {
    const table = categoryId ? catalogItems : catalogCategories;
    const scope = and(
      eq(table.tenantId, this.tenantId),
      ne(table.status, "archived"),
      categoryId ? eq(catalogItems.categoryId, categoryId) : undefined,
    );
    // Lock in stable order so two simultaneous drops cannot interleave.
    const current = await this.transaction
      .select({ id: table.id, version: table.version, sortOrder: table.sortOrder })
      .from(table).where(scope).orderBy(asc(table.id)).for("update");
    const byId = new Map(current.map(row => [row.id, row]));
    if (entries.length !== current.length ||
        entries.some(row => byId.get(row.id)?.version !== row.version)) return null;

    const ordered = entries.map(({ id, version }, sortOrder) => ({
      id, sortOrder, version: byId.get(id)?.sortOrder === sortOrder ? version : version + 1,
    }));
    const changes = ordered.filter((row, index) => row.version !== entries[index].version);
    if (changes.length) {
      const positions = sql.join(changes.map(row => sql`when ${row.id}::uuid then ${row.sortOrder}::integer`), sql` `);
      await this.transaction.update(table)
        .set({
          sortOrder: sql`case ${table.id} ${positions} end`,
          version: sql`${table.version} + 1`,
          updatedAt: new Date(),
        })
        .where(and(scope, inArray(table.id, changes.map(row => row.id))));
    }
    return ordered;
  }

  listCategories() {
    return this.transaction
      .select()
      .from(catalogCategories)
      .where(eq(catalogCategories.tenantId, this.tenantId))
      .orderBy(asc(catalogCategories.sortOrder), asc(catalogCategories.name));
  }

  async findCategory(id: string, lockForUpdate = false) {
    const query = this.transaction
      .select()
      .from(catalogCategories)
      .where(
        and(
          eq(catalogCategories.tenantId, this.tenantId),
          eq(catalogCategories.id, id),
        ),
      )
      .limit(1);
    const [category] = await (lockForUpdate ? query.for("update") : query);
    return category ?? null;
  }

  async createCategory(
    values: Omit<typeof catalogCategories.$inferInsert, "tenantId">,
  ) {
    const [category] = await this.transaction
      .insert(catalogCategories)
      .values({ ...values, tenantId: this.tenantId })
      .returning();
    return category!;
  }

  async updateCategory(
    id: string,
    version: number,
    values: Partial<typeof catalogCategories.$inferInsert>,
  ) {
    const [category] = await this.transaction
      .update(catalogCategories)
      .set({
        ...values,
        version: sql`${catalogCategories.version} + 1`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(catalogCategories.tenantId, this.tenantId),
          eq(catalogCategories.id, id),
          eq(catalogCategories.version, version),
        ),
      )
      .returning();
    return category ?? null;
  }

  async countCategoryChildren(categoryId: string) {
    const [items] = await this.transaction
      .select({ value: count() })
      .from(catalogItems)
      .where(
        and(
          eq(catalogItems.tenantId, this.tenantId),
          eq(catalogItems.categoryId, categoryId),
          ne(catalogItems.status, "archived"),
        ),
      );
    const [combos] = await this.transaction
      .select({ value: count() })
      .from(catalogCombos)
      .where(
        and(
          eq(catalogCombos.tenantId, this.tenantId),
          eq(catalogCombos.categoryId, categoryId),
          ne(catalogCombos.status, "archived"),
        ),
      );
    return Number(items?.value ?? 0) + Number(combos?.value ?? 0);
  }

  listOptionImages(ids: string[]) {
    return this.transaction
      .select({ id: mediaAssets.id, mimeType: mediaAssets.mimeType, publicUrl: mediaAssets.publicUrl })
      .from(mediaAssets)
      .where(and(
        eq(mediaAssets.tenantId, this.tenantId), eq(mediaAssets.status, "ready"),
        inArray(mediaAssets.id, ids),
      ));
  }

  async findMedia(id: string | null | undefined) {
    if (!id) return null;
    const [media] = await this.transaction
      .select()
      .from(mediaAssets)
      .where(
        and(eq(mediaAssets.tenantId, this.tenantId), eq(mediaAssets.id, id)),
      )
      .limit(1);
    return media ?? null;
  }

  listItems() {
    return this.transaction
      .select()
      .from(catalogItems)
      .where(eq(catalogItems.tenantId, this.tenantId))
      .orderBy(asc(catalogItems.sortOrder), asc(catalogItems.name));
  }

  async listActiveItemAddonGroups() {
    // Keep required groups even when their last available option was paused.
    const rows = await this.transaction
      .select({
        itemId: itemAddonGroups.itemId,
        group: {
          id: addonGroups.id, name: addonGroups.name,
          minSelected: addonGroups.minSelected, maxSelected: addonGroups.maxSelected,
        },
        option: { id: addonOptions.id, name: addonOptions.name, priceDelta: addonOptions.priceDelta },
      })
      .from(itemAddonGroups)
      .innerJoin(addonGroups, and(
        eq(addonGroups.tenantId, itemAddonGroups.tenantId),
        eq(addonGroups.id, itemAddonGroups.addonGroupId),
        eq(addonGroups.status, "active"),
      ))
      .leftJoin(addonOptions, and(
        eq(addonOptions.tenantId, addonGroups.tenantId),
        eq(addonOptions.groupId, addonGroups.id),
        eq(addonOptions.status, "active"),
      ))
      .where(eq(itemAddonGroups.tenantId, this.tenantId))
      .orderBy(
        asc(itemAddonGroups.itemId), asc(itemAddonGroups.sortOrder), asc(addonGroups.id),
        asc(addonOptions.sortOrder), asc(addonOptions.name), asc(addonOptions.id),
      );

    type Row = typeof rows[number];
    type Group = Row["group"] & { options: NonNullable<Row["option"]>[] };
    const byItem = new Map<string, Group[]>();
    for (const { itemId, group, option } of rows) {
      const groups = byItem.get(itemId) ?? [];
      const last = groups.at(-1);
      if (last?.id === group.id) {
        if (option) last.options.push(option);
      } else {
        groups.push({ ...group, options: option ? [option] : [] });
        byItem.set(itemId, groups);
      }
    }
    return byItem;
  }

  listExistingItemNames(names: string[]) {
    return this.transaction
      .select({ normalizedName: catalogItems.normalizedName })
      .from(catalogItems)
      .where(
        and(
          eq(catalogItems.tenantId, this.tenantId),
          isNull(catalogItems.archivedAt),
          inArray(catalogItems.normalizedName, names),
        ),
      );
  }

  async findItem(id: string) {
    const [item] = await this.transaction
      .select()
      .from(catalogItems)
      .where(
        and(eq(catalogItems.tenantId, this.tenantId), eq(catalogItems.id, id)),
      )
      .limit(1);
    return item ?? null;
  }

  async findItemByBarcode(barcode: string) {
    const [item] = await this.transaction
      .select()
      .from(catalogItems)
      .where(
        and(
          eq(catalogItems.tenantId, this.tenantId),
          eq(catalogItems.barcode, barcode),
          sql`${catalogItems.archivedAt} is null`,
        ),
      )
      .limit(1);
    return item ?? null;
  }

  async findWeightedItemByPlu(pluCode: string) {
    const [item] = await this.transaction
      .select()
      .from(catalogItems)
      .where(
        and(
          eq(catalogItems.tenantId, this.tenantId),
          eq(catalogItems.itemType, "weighted"),
          eq(catalogItems.barcode, pluCode),
          sql`${catalogItems.archivedAt} is null`,
        ),
      )
      .limit(1);
    return item ?? null;
  }

  async findItems(ids: string[]) {
    if (ids.length === 0) return [];
    return this.transaction
      .select()
      .from(catalogItems)
      .where(
        and(
          eq(catalogItems.tenantId, this.tenantId),
          inArray(catalogItems.id, ids),
        ),
      );
  }

  private nextItemPosition(categoryId: string) {
    return sql<number>`(select coalesce(max(sort_order), -1) + 1
      from ${catalogItems}
      where tenant_id = ${this.tenantId} and category_id = ${categoryId} and status <> 'archived')`;
  }

  async createItem(
    values: Omit<typeof catalogItems.$inferInsert, "tenantId">,
    addonGroupIds: string[],
  ) {
    const [item] = await this.transaction
      .insert(catalogItems)
      .values({
        ...values,
        tenantId: this.tenantId,
        sortOrder: values.sortOrder ?? this.nextItemPosition(values.categoryId),
      })
      .returning();
    if (addonGroupIds.length > 0) {
      await this.transaction.insert(itemAddonGroups).values(
        addonGroupIds.map((addonGroupId, sortOrder) => ({
          tenantId: this.tenantId,
          itemId: item!.id,
          addonGroupId,
          sortOrder,
        })),
      );
    }
    return item!;
  }

  async updateItem(
    id: string,
    version: number,
    values: Partial<typeof catalogItems.$inferInsert>,
    addonGroupIds?: string[],
    movedToCategory?: string,
  ) {
    const [item] = await this.transaction
      .update(catalogItems)
      .set({
        ...values,
        ...(movedToCategory && values.sortOrder == null ? { sortOrder: this.nextItemPosition(movedToCategory) } : {}),
        version: sql`${catalogItems.version} + 1`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(catalogItems.tenantId, this.tenantId),
          eq(catalogItems.id, id),
          eq(catalogItems.version, version),
        ),
      )
      .returning();
    if (!item) return null;
    if (addonGroupIds) {
      await this.transaction
        .delete(itemAddonGroups)
        .where(
          and(
            eq(itemAddonGroups.tenantId, this.tenantId),
            eq(itemAddonGroups.itemId, id),
          ),
        );
      if (addonGroupIds.length > 0) {
        await this.transaction.insert(itemAddonGroups).values(
          addonGroupIds.map((addonGroupId, sortOrder) => ({
            tenantId: this.tenantId,
            itemId: id,
            addonGroupId,
            sortOrder,
          })),
        );
      }
    }
    return item;
  }

  async findAddonGroups(ids: string[]) {
    if (ids.length === 0) return [];
    return this.transaction
      .select()
      .from(addonGroups)
      .where(
        and(
          eq(addonGroups.tenantId, this.tenantId),
          inArray(addonGroups.id, ids),
        ),
      );
  }

  async findAddonGroup(id: string) {
    const [group] = await this.transaction
      .select()
      .from(addonGroups)
      .where(
        and(eq(addonGroups.tenantId, this.tenantId), eq(addonGroups.id, id)),
      )
      .limit(1);
    return group ?? null;
  }

  async createAddonGroup(input: {
    group: Omit<typeof addonGroups.$inferInsert, "tenantId">;
    options: Array<
      Omit<typeof addonOptions.$inferInsert, "groupId" | "tenantId">
    >;
  }) {
    const [group] = await this.transaction
      .insert(addonGroups)
      .values({ ...input.group, tenantId: this.tenantId })
      .returning();
    const createdOptions = input.options.length
      ? await this.transaction
          .insert(addonOptions)
          .values(
            input.options.map((option) => ({
              ...option,
              tenantId: this.tenantId,
              groupId: group!.id,
            })),
          )
          .returning()
      : [];
    return { ...group!, options: createdOptions };
  }

  async updateAddonGroup(
    id: string,
    version: number,
    values: Partial<typeof addonGroups.$inferInsert>,
    options?: Array<
      Omit<typeof addonOptions.$inferInsert, "groupId" | "tenantId">
    >,
  ) {
    const [group] = await this.transaction
      .update(addonGroups)
      .set({
        ...values,
        version: sql`${addonGroups.version} + 1`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(addonGroups.tenantId, this.tenantId),
          eq(addonGroups.id, id),
          eq(addonGroups.version, version),
        ),
      )
      .returning();
    if (!group) return null;
    if (options) {
      await this.transaction
        .update(addonOptions)
        .set({
          status: "archived",
          archivedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(addonOptions.tenantId, this.tenantId),
            eq(addonOptions.groupId, id),
            ne(addonOptions.status, "archived"),
          ),
        );
      await this.transaction.insert(addonOptions).values(
        options.map((option) => ({
          ...option,
          tenantId: this.tenantId,
          groupId: id,
        })),
      );
      const activeOptions = await this.transaction
        .select()
        .from(addonOptions)
        .where(
          and(
            eq(addonOptions.tenantId, this.tenantId),
            eq(addonOptions.groupId, id),
            ne(addonOptions.status, "archived"),
          ),
        )
        .orderBy(asc(addonOptions.sortOrder), asc(addonOptions.name));
      return { ...group, options: activeOptions };
    }
    return group;
  }

  async createCombo(
    values: Omit<typeof catalogCombos.$inferInsert, "tenantId">,
    items: Array<{ itemId: string; quantity: number; sortOrder: number }>,
  ) {
    const [combo] = await this.transaction
      .insert(catalogCombos)
      .values({ ...values, tenantId: this.tenantId })
      .returning();
    await this.transaction
      .insert(comboItems)
      .values(
        items.map((item) => ({
          ...item,
          tenantId: this.tenantId,
          comboId: combo!.id,
        })),
      );
    return combo!;
  }

  async findCombo(id: string) {
    const [combo] = await this.transaction
      .select()
      .from(catalogCombos)
      .where(
        and(
          eq(catalogCombos.tenantId, this.tenantId),
          eq(catalogCombos.id, id),
        ),
      )
      .limit(1);
    return combo ?? null;
  }

  async findComboItems(comboId: string) {
    return this.transaction
      .select()
      .from(comboItems)
      .where(
        and(
          eq(comboItems.tenantId, this.tenantId),
          eq(comboItems.comboId, comboId),
        ),
      )
      .orderBy(asc(comboItems.sortOrder));
  }

  async updateCombo(
    id: string,
    version: number,
    values: Partial<typeof catalogCombos.$inferInsert>,
    items?: Array<{ itemId: string; quantity: number; sortOrder: number }>,
  ) {
    const [combo] = await this.transaction
      .update(catalogCombos)
      .set({
        ...values,
        version: sql`${catalogCombos.version} + 1`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(catalogCombos.tenantId, this.tenantId),
          eq(catalogCombos.id, id),
          eq(catalogCombos.version, version),
        ),
      )
      .returning();
    if (!combo) return null;
    if (items) {
      await this.transaction
        .delete(comboItems)
        .where(
          and(
            eq(comboItems.tenantId, this.tenantId),
            eq(comboItems.comboId, id),
          ),
        );
      await this.transaction
        .insert(comboItems)
        .values(
          items.map((item) => ({
            ...item,
            tenantId: this.tenantId,
            comboId: id,
          })),
        );
    }
    return combo;
  }

  /**
   * Vista enriquecida para el backoffice: productos con URLs de media lista
   * para mostrar y los grupos de adicionales vinculados a cada producto.
   */
  async listItemsWithMedia(includeAddonLinks = true) {
    const videoAssets = alias(mediaAssets, "video_assets");
    const addonGroupIds = includeAddonLinks
      ? sql<string[]>`array(
          select ${itemAddonGroups.addonGroupId}
          from ${itemAddonGroups}
          where ${itemAddonGroups.tenantId} = ${catalogItems.tenantId}
            and ${itemAddonGroups.itemId} = ${catalogItems.id}
          order by ${itemAddonGroups.sortOrder}
        )`
      : sql<string[]>`array[]::uuid[]`;
    const rows = await this.transaction
      .select({
        item: catalogItems,
        imageUrl: sql<string | null>`case when ${mediaAssets.status} = 'ready' then ${mediaAssets.publicUrl} end`,
        videoUrl: sql<string | null>`case when ${videoAssets.status} = 'ready' then ${videoAssets.publicUrl} end`,
        addonGroupIds,
      })
      .from(catalogItems)
      .leftJoin(
        mediaAssets,
        and(
          eq(mediaAssets.tenantId, catalogItems.tenantId),
          eq(mediaAssets.id, catalogItems.imageAssetId),
        ),
      )
      .leftJoin(
        videoAssets,
        and(
          eq(videoAssets.tenantId, catalogItems.tenantId),
          eq(videoAssets.id, catalogItems.videoAssetId),
        ),
      )
      .where(eq(catalogItems.tenantId, this.tenantId))
      .orderBy(asc(catalogItems.sortOrder), asc(catalogItems.name));

    return rows.map(({ item, ...details }) => ({ ...item, ...details }));
  }

  async listAddonGroupsWithOptions() {
    const rows = await this.transaction
      .select({ group: addonGroups, option: addonOptions, imageUrl: mediaAssets.publicUrl })
      .from(addonGroups)
      .leftJoin(
        addonOptions,
        and(
          eq(addonOptions.tenantId, addonGroups.tenantId),
          eq(addonOptions.groupId, addonGroups.id),
          ne(addonOptions.status, "archived"),
        ),
      )
      .leftJoin(mediaAssets, and(
        eq(mediaAssets.tenantId, addonOptions.tenantId),
        eq(mediaAssets.id, addonOptions.imageAssetId),
        eq(mediaAssets.status, "ready"),
      ))
      .where(eq(addonGroups.tenantId, this.tenantId))
      .orderBy(
        asc(addonGroups.sortOrder), asc(addonGroups.name), asc(addonGroups.id),
        asc(addonOptions.sortOrder), asc(addonOptions.name),
      );
    const groups = new Map<string, typeof addonGroups.$inferSelect & {
      options: Array<typeof addonOptions.$inferSelect & { imageUrl: string | null }>;
    }>();
    for (const { group, option, imageUrl } of rows) {
      const entry = groups.get(group.id) ?? { ...group, options: [] };
      if (option) entry.options.push({ ...option, imageUrl });
      groups.set(group.id, entry);
    }
    return [...groups.values()];
  }

  async listCombosWithItems() {
    const rows = await this.transaction
      .select({
        combo: catalogCombos,
        imageUrl: sql<string | null>`case when ${mediaAssets.status} = 'ready' then ${mediaAssets.publicUrl} end`,
        line: comboItems,
        itemName: catalogItems.name,
      })
      .from(catalogCombos)
      .leftJoin(
        mediaAssets,
        and(
          eq(mediaAssets.tenantId, catalogCombos.tenantId),
          eq(mediaAssets.id, catalogCombos.imageAssetId),
        ),
      )
      .leftJoin(
        comboItems,
        and(eq(comboItems.tenantId, catalogCombos.tenantId), eq(comboItems.comboId, catalogCombos.id)),
      )
      .leftJoin(
        catalogItems,
        and(
          eq(catalogItems.tenantId, comboItems.tenantId),
          eq(catalogItems.id, comboItems.itemId),
        ),
      )
      .where(eq(catalogCombos.tenantId, this.tenantId))
      .orderBy(asc(catalogCombos.name), asc(catalogCombos.id), asc(comboItems.sortOrder));
    const combos = new Map<string, typeof catalogCombos.$inferSelect & {
      imageUrl: string | null;
      items: Array<{ itemId: string; itemName: string; quantity: number; sortOrder: number }>;
    }>();
    for (const { combo, imageUrl, line, itemName } of rows) {
      const entry = combos.get(combo.id) ?? { ...combo, imageUrl, items: [] };
      if (line && itemName !== null) {
        entry.items.push({
          itemId: line.itemId,
          itemName,
          quantity: line.quantity,
          sortOrder: line.sortOrder,
        });
      }
      combos.set(combo.id, entry);
    }
    return [...combos.values()];
  }
}
