import { and, asc, eq } from "drizzle-orm";
import {
  addonGroups,
  addonOptions,
  catalogCategories,
  catalogCombos,
  catalogItems,
  comboItems,
  itemAddonGroups,
  mediaAssets,
  tenantSettings,
} from "@/db/schema";
import { mediaUrl } from "@/features/catalog/domain/published-media";
import { alias } from "drizzle-orm/pg-core";
import type { TenantTransaction } from "@/db/tenant-transaction";

export async function loadPublication(transaction: TenantTransaction, tenantId: string) {
  const videoMediaAssets = alias(mediaAssets, "video_media_assets");
  const settingsResult = await transaction
    .select({ menuTheme: tenantSettings.menuTheme })
    .from(tenantSettings)
    .where(eq(tenantSettings.tenantId, tenantId))
    .limit(1);
  const categories = await transaction
    .select()
    .from(catalogCategories)
    .where(
      and(
        eq(catalogCategories.tenantId, tenantId),
        eq(catalogCategories.status, "active"),
      ),
    )
    .orderBy(asc(catalogCategories.sortOrder), asc(catalogCategories.name), asc(catalogCategories.id));
  const items = await transaction
    .select({
      item: catalogItems,
      media: mediaAssets,
      videoMedia: videoMediaAssets,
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
      videoMediaAssets,
      and(
        eq(videoMediaAssets.tenantId, catalogItems.tenantId),
        eq(videoMediaAssets.id, catalogItems.videoAssetId),
      ),
    )
    .where(
      and(
        eq(catalogItems.tenantId, tenantId),
        eq(catalogItems.status, "active"),
      ),
    )
    .orderBy(asc(catalogItems.sortOrder), asc(catalogItems.name), asc(catalogItems.id));
  const combos = await transaction
    .select({ combo: catalogCombos, media: mediaAssets })
    .from(catalogCombos)
    .leftJoin(
      mediaAssets,
      and(
        eq(mediaAssets.tenantId, catalogCombos.tenantId),
        eq(mediaAssets.id, catalogCombos.imageAssetId),
      ),
    )
    .where(
      and(
        eq(catalogCombos.tenantId, tenantId),
        eq(catalogCombos.status, "active"),
      ),
    )
    .orderBy(asc(catalogCombos.name));
  const groups = await transaction
    .select()
    .from(addonGroups)
    .where(
      and(eq(addonGroups.tenantId, tenantId), eq(addonGroups.status, "active")),
    );
  const options = await transaction
    .select({ option: addonOptions, media: mediaAssets })
    .from(addonOptions)
    .leftJoin(mediaAssets, and(
      eq(mediaAssets.tenantId, addonOptions.tenantId),
      eq(mediaAssets.id, addonOptions.imageAssetId),
      eq(mediaAssets.status, "ready"),
    ))
    .where(
      and(eq(addonOptions.tenantId, tenantId), eq(addonOptions.status, "active")),
    )
    .orderBy(asc(addonOptions.sortOrder), asc(addonOptions.name), asc(addonOptions.id));
  const itemGroups = await transaction
    .select()
    .from(itemAddonGroups)
    .where(eq(itemAddonGroups.tenantId, tenantId))
    .orderBy(asc(itemAddonGroups.sortOrder), asc(itemAddonGroups.addonGroupId));
  const comboLines = await transaction
    .select()
    .from(comboItems)
    .where(eq(comboItems.tenantId, tenantId))
    .orderBy(asc(comboItems.sortOrder));

  const itemsByCategory = Map.groupBy(items, ({ item }) => item.categoryId);
  const combosByCategory = Map.groupBy(combos, ({ combo }) => combo.categoryId);
  const linesByCombo = Map.groupBy(comboLines, (line) => line.comboId);
  const activeItems = new Set(items.map(({ item }) => item.id));
  const linksByItem = Map.groupBy(itemGroups, (link) => link.itemId);
  const optionsByGroup = Map.groupBy(options.map(({ option, media }) => ({
    ...option,
    imageUrl: media ? mediaUrl(media) : null,
  })), (option) => option.groupId);
  const groupsById = new Map(groups.map((group) => [
    group.id,
    { ...group, options: optionsByGroup.get(group.id) ?? [] },
  ]));
  return {
    menuTheme: settingsResult[0]?.menuTheme ?? "classic",
    categories: categories.map((category) => ({
      id: category.id,
      name: category.name,
      items: (itemsByCategory.get(category.id) ?? []).map(({ item, media, videoMedia }) => ({
        ...item,
        imageUrl: media?.status === "ready" ? mediaUrl(media) : null,
        videoUrl: videoMedia?.status === "ready" ? mediaUrl(videoMedia) : null,
        addonGroups: (linksByItem.get(item.id) ?? []).flatMap(({ addonGroupId }) => {
          const group = groupsById.get(addonGroupId);
          return group ? [group] : [];
        }),
      })),
      combos: (combosByCategory.get(category.id) ?? []).flatMap(({ combo, media }) => {
        const lines = linesByCombo.get(combo.id);
        if (!lines?.length || !lines.every((line) => activeItems.has(line.itemId))) return [];
        return [{
          ...combo,
          imageUrl: media?.status === "ready" ? mediaUrl(media) : null,
          items: lines,
        }];
      }),
    })),
  };
}
