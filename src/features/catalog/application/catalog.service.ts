import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  withTenantTransaction,
  type TenantTransaction,
} from "@/db/tenant-transaction";
import type { TenantContext } from "@/lib/tenant-context/types";
import type { TenantPreset } from "@/db/schema/platform";
import { appendAuditEvent } from "@/lib/audit/audit.service";
import { appendOutboxEvent } from "@/lib/outbox/outbox.service";
import {
  addonGroupInputSchema,
  addonGroupPatchSchema,
  assertArchivableCategory,
  assertPublishableCombo,
  assertPublishableItem,
  CatalogRuleViolationError,
  catalogItemInputSchema,
  catalogItemPatchSchema,
  catalogOrderSchema,
  mediaImageMimeTypes,
  categoryInputSchema,
  categoryPatchSchema,
  comboInputSchema,
  comboPatchSchema,
  isScaleBarcode,
  normalizeCatalogName,
  normalizePluCode,
} from "@/features/catalog/domain/catalog.rules";
import { CatalogRepository } from "@/features/catalog/infrastructure/catalog.repository";
import { DiscountRepository } from "@/features/discounts/infrastructure/discount.repository";
import { catalogImportSchema } from "@/features/catalog/domain/catalog-import";
import { searchProjectionSyncService } from "@/features/search/application/search-sync.service";

export class CatalogNotFoundError extends Error {}
export class CatalogConflictError extends Error {}
export class CatalogEntitlementDeniedError extends Error {}

async function requireCatalogManagement(repository: CatalogRepository) {
  if (!(await repository.hasCatalogEntitlement())) {
    throw new CatalogEntitlementDeniedError(
      "Catalog management is unavailable.",
    );
  }
}

async function assertBarcodeIsNotCoupon(
  transaction: TenantTransaction,
  tenantId: string,
  barcode: string | null | undefined,
) {
  if (!barcode) return;
  const couponCode = await new DiscountRepository(
    transaction,
    tenantId,
  ).codeForEpc(barcode);
  if (couponCode) {
    throw new CatalogRuleViolationError(
      `Ese código de barras ya identifica el descuento ${couponCode}.`,
    );
  }
}

async function recordMutation(
  transaction: TenantTransaction,
  context: TenantContext,
  input: { action: string; resourceType: string; resourceId: string },
) {
  await appendAuditEvent(transaction, context, {
    ...input,
    outcome: "allowed",
    metadata: {},
  });
  await appendOutboxEvent(transaction, context, {
    aggregateType: input.resourceType,
    aggregateId: input.resourceId,
    eventType: input.action,
    payload: {},
  });
}

async function optionImages(repository: CatalogRepository, options: { imageAssetId?: string | null }[]) {
  const ids = [...new Set(options.flatMap(option => option.imageAssetId ? [option.imageAssetId] : []))];
  const assets = ids.length ? await repository.listOptionImages(ids) : [];
  if (assets.length !== ids.length || assets.some(asset =>
    !asset.publicUrl || !mediaImageMimeTypes.some(type => type === asset.mimeType))) {
    throw new CatalogConflictError("Invalid add-on image.");
  }
  const urls = new Map(assets.map(asset => [asset.id, asset.publicUrl]));
  return <T extends { imageAssetId: string | null }>(option: T) => ({
    ...option, imageUrl: option.imageAssetId ? urls.get(option.imageAssetId) ?? null : null,
  });
}

function versionedArchiveInput(value: unknown) {
  return z
    .object({ version: z.number().int().positive() })
    .strict()
    .parse(value);
}

export class CatalogService {
  reorder(context: TenantContext, value: unknown) {
    const { entries, categoryId } = catalogOrderSchema.parse(value);
    return withTenantTransaction(context, async (transaction) => {
      const repository = new CatalogRepository(transaction, context.tenantId);
      await requireCatalogManagement(repository);
      const data = await repository.reorder(entries, categoryId);
      if (!data) throw new CatalogConflictError("Catalog order conflict.");
      await recordMutation(transaction, context, {
        action: categoryId ? "catalog.items.reordered" : "catalog.categories.reordered",
        resourceType: categoryId ? "catalog_category" : "tenant",
        resourceId: categoryId ?? context.tenantId,
      });
      return { data };
    });
  }

  listCategories(context: TenantContext) {
    return withTenantTransaction(context, async (transaction) => {
      const repository = new CatalogRepository(transaction, context.tenantId);
      await requireCatalogManagement(repository);
      return repository.listCategories();
    });
  }

  createCategory(context: TenantContext, value: unknown) {
    const input = categoryInputSchema.parse(value);
    return withTenantTransaction(context, async (transaction) => {
      const repository = new CatalogRepository(transaction, context.tenantId);
      await requireCatalogManagement(repository);
      const category = await repository.createCategory({
        ...input,
        normalizedName: normalizeCatalogName(input.name),
      });
      await recordMutation(transaction, context, {
        action: "catalog.category.created",
        resourceType: "catalog_category",
        resourceId: category.id,
      });
      return category;
    });
  }

  async updateCategory(context: TenantContext, categoryId: string, value: unknown) {
    const { version, ...input } = categoryPatchSchema.parse(value);
    const category = await withTenantTransaction(context, async (transaction) => {
      const repository = new CatalogRepository(transaction, context.tenantId);
      await requireCatalogManagement(repository);
      if (!(await repository.findCategory(categoryId))) {
        throw new CatalogNotFoundError("Category not found.");
      }
      const updatedCategory = await repository.updateCategory(categoryId, version, {
        ...input,
        ...(input.name
          ? { normalizedName: normalizeCatalogName(input.name) }
          : {}),
      });
      if (!updatedCategory)
        throw new CatalogConflictError("Category version conflict.");
      await recordMutation(transaction, context, {
        action: "catalog.category.updated",
        resourceType: "catalog_category",
        resourceId: updatedCategory.id,
      });
      return updatedCategory;
    });

    if (input.name) {
      try {
        await withTenantTransaction(context, async (transaction) => {
          await searchProjectionSyncService.syncCategoryRename(
            transaction,
            context.tenantId,
            categoryId,
            category.name,
          );
        });
      } catch (err) {
        console.warn("[catalog] Search projection sync failed for category rename:", err);
      }
    }

    return category;
  }

  archiveCategory(context: TenantContext, categoryId: string, value: unknown) {
    const { version } = versionedArchiveInput(value);
    return withTenantTransaction(context, async (transaction) => {
      const repository = new CatalogRepository(transaction, context.tenantId);
      await requireCatalogManagement(repository);
      const category = await repository.findCategory(categoryId, true);
      if (!category) throw new CatalogNotFoundError("Category not found.");
      assertArchivableCategory({
        sellableChildren: await repository.countCategoryChildren(categoryId),
      });
      const archived = await repository.updateCategory(categoryId, version, {
        status: "archived",
        archivedAt: new Date(),
      });
      if (!archived)
        throw new CatalogConflictError("Category version conflict.");
      await recordMutation(transaction, context, {
        action: "catalog.category.archived",
        resourceType: "catalog_category",
        resourceId: archived.id,
      });
    });
  }

  listItems(context: TenantContext) {
    return withTenantTransaction(context, async (transaction) => {
      const repository = new CatalogRepository(transaction, context.tenantId);
      await requireCatalogManagement(repository);
      return repository.listItems();
    });
  }

  listItemsWithMedia(context: TenantContext) {
    return withTenantTransaction(context, async (transaction) => {
      const repository = new CatalogRepository(transaction, context.tenantId);
      await requireCatalogManagement(repository);
      return repository.listItemsWithMedia();
    });
  }

  loadEditor(context: TenantContext, preset: TenantPreset) {
    return withTenantTransaction(context, async (transaction) => {
      const repository = new CatalogRepository(transaction, context.tenantId);
      await requireCatalogManagement(repository);
      const includeMenuExtras = preset !== "express_retail";
      const categories = await repository.listCategories();
      const items = await repository.listItemsWithMedia(includeMenuExtras);
      const addonGroups = includeMenuExtras ? await repository.listAddonGroupsWithOptions() : [];
      const combos = includeMenuExtras ? await repository.listCombosWithItems() : [];
      return { categories, items, addonGroups, combos };
    });
  }

  importMenu(context: TenantContext, value: unknown) {
    const { rows } = catalogImportSchema.parse(value);
    return withTenantTransaction(context, async (transaction) => {
      const repository = new CatalogRepository(transaction, context.tenantId);
      await requireCatalogManagement(repository);
      const existingCategories = await repository.listCategories();
      const categoryByName = new Map(
        existingCategories
          .filter((category) => category.status !== "archived")
          .map((category) => [category.normalizedName, category]),
      );
      const existingItems = await repository.listExistingItemNames(
        rows.map(({ name }) => normalizeCatalogName(name)),
      );
      const itemNames = new Set(existingItems.map(({ normalizedName }) => normalizedName));
      const lockedCategories = new Set<string>();
      const categories = [];
      const items = [];

      for (const row of rows) {
        const normalizedName = normalizeCatalogName(row.name);
        if (itemNames.has(normalizedName)) continue;

        const categoryName = normalizeCatalogName(row.category);
        let category = categoryByName.get(categoryName);
        if (category && !lockedCategories.has(category.id)) {
          const current = await repository.findCategory(category.id, true);
          if (!current || current.status === "archived" || current.normalizedName !== categoryName) {
            throw new CatalogConflictError("Category version conflict.");
          }
        }
        if (!category) {
          category = await repository.createCategory({
            name: row.category,
            normalizedName: categoryName,
            sortOrder: existingCategories.length + categories.length,
            status: "draft",
          });
          categoryByName.set(categoryName, category);
          categories.push(category);
          await recordMutation(transaction, context, {
            action: "catalog.category.created",
            resourceType: "catalog_category",
            resourceId: category.id,
          });
        }
        lockedCategories.add(category.id);

        const item = await repository.createItem({
          categoryId: category.id,
          name: row.name,
          normalizedName,
          description: row.description,
          price: row.price,
          currency: "ARS",
          status: "draft",
        }, []);
        await recordMutation(transaction, context, {
          action: "catalog.item.created",
          resourceType: "catalog_item",
          resourceId: item.id,
        });
        items.push(item);
        itemNames.add(normalizedName);
      }

      return { categories, items, skipped: rows.length - items.length };
    });
  }

  listAddonGroups(context: TenantContext) {
    return withTenantTransaction(context, async (transaction) => {
      const repository = new CatalogRepository(transaction, context.tenantId);
      await requireCatalogManagement(repository);
      return repository.listAddonGroupsWithOptions();
    });
  }

  listCombos(context: TenantContext) {
    return withTenantTransaction(context, async (transaction) => {
      const repository = new CatalogRepository(transaction, context.tenantId);
      await requireCatalogManagement(repository);
      return repository.listCombosWithItems();
    });
  }

  async createItem(context: TenantContext, value: unknown) {
    const input = catalogItemInputSchema.parse(value);
    const item = await withTenantTransaction(context, async (transaction) => {
      const repository = new CatalogRepository(transaction, context.tenantId);
      await requireCatalogManagement(repository);
      const category = await repository.findCategory(input.categoryId);
      const media = await repository.findMedia(input.imageAssetId);
      const video = await repository.findMedia(input.videoAssetId);
      const groups = await repository.findAddonGroups(input.addonGroupIds);
      if (!category || groups.length !== new Set(input.addonGroupIds).size) {
        throw new CatalogNotFoundError("Catalog relationship not found.");
      }
      if (input.imageAssetId && !media) {
        throw new CatalogNotFoundError("Catalog media not found.");
      }
      if (input.videoAssetId && !video) {
        throw new CatalogNotFoundError("Catalog video not found.");
      }
      if (input.status === "active") {
        assertPublishableItem({
          categoryStatus: category.status,
          mediaStatus: media?.status,
        });
        if (video) {
          assertPublishableItem({
            categoryStatus: category.status,
            mediaStatus: video.status,
          });
        }
      }
      const { addonGroupIds, ...values } = input;
      const isWeighted = values.itemType === "weighted";
      if (!isWeighted && values.barcode && isScaleBarcode(values.barcode, context.tenantPreset)) {
        throw new CatalogRuleViolationError("Ese código está reservado para etiquetas de balanza.");
      }
      const normalizedBarcode = isWeighted
        ? normalizePluCode(values.barcode ?? "", context.tenantPreset)
        : values.barcode;
      if (isWeighted && !/^(?!00000)\d{5}$/.test(normalizedBarcode ?? "")) {
        throw new CatalogRuleViolationError(
          "Weighted items require a valid 5-digit non-zero PLU code.",
        );
      }
      await assertBarcodeIsNotCoupon(
        transaction,
        context.tenantId,
        normalizedBarcode,
      );
      const createdItem = await repository.createItem(
        {
          ...values,
          barcode: normalizedBarcode,
          trackStock: isWeighted ? false : values.trackStock,
          stockQuantity: isWeighted ? 0 : values.stockQuantity,
          isGeneric: isWeighted ? false : values.isGeneric,
          genericIcon: isWeighted ? null : values.genericIcon,
          normalizedName: normalizeCatalogName(input.name),
        },
        [...new Set(addonGroupIds)],
      );
      await recordMutation(transaction, context, {
        action: "catalog.item.created",
        resourceType: "catalog_item",
        resourceId: createdItem.id,
      });
      return createdItem;
    });

    if (item.status === "active") {
      try {
        await withTenantTransaction(context, async (transaction) => {
          await searchProjectionSyncService.syncItem(
            transaction,
            context.tenantId,
            item,
          );
        });
      } catch (err) {
        console.warn("[catalog] Search projection sync failed for created item:", err);
      }
    }

    return item;
  }

  async updateItem(context: TenantContext, itemId: string, value: unknown) {
    const { version, addonGroupIds, ...input } =
      catalogItemPatchSchema.parse(value);
    const item = await withTenantTransaction(context, async (transaction) => {
      const repository = new CatalogRepository(transaction, context.tenantId);
      await requireCatalogManagement(repository);
      const current = await repository.findItem(itemId);
      if (!current) throw new CatalogNotFoundError("Item not found.");
      const category = await repository.findCategory(
        input.categoryId ?? current.categoryId,
      );
      const imageAssetId =
        input.imageAssetId === undefined
          ? current.imageAssetId
          : input.imageAssetId;
      const media = await repository.findMedia(imageAssetId);
      const videoAssetId =
        input.videoAssetId === undefined
          ? current.videoAssetId
          : input.videoAssetId;
      const video = await repository.findMedia(videoAssetId);
      if (!category || (imageAssetId && !media)) {
        throw new CatalogNotFoundError("Catalog relationship not found.");
      }
      if (videoAssetId && !video) {
        throw new CatalogNotFoundError("Catalog video not found.");
      }
      if (addonGroupIds) {
        const groups = await repository.findAddonGroups(addonGroupIds);
        if (groups.length !== new Set(addonGroupIds).size) {
          throw new CatalogNotFoundError("Add-on group not found.");
        }
      }
      if ((input.status ?? current.status) === "active") {
        assertPublishableItem({
          categoryStatus: category.status,
          mediaStatus: media?.status,
        });
        if (video) {
          assertPublishableItem({
            categoryStatus: category.status,
            mediaStatus: video.status,
          });
        }
      }
      const effectiveItemType = input.itemType ?? current.itemType;
      const isWeighted = effectiveItemType === "weighted";
      const rawBarcode =
        input.barcode === undefined ? current.barcode : input.barcode;
      if (!isWeighted && rawBarcode && rawBarcode !== current.barcode && isScaleBarcode(rawBarcode, context.tenantPreset)) {
        throw new CatalogRuleViolationError("Ese código está reservado para etiquetas de balanza.");
      }
      const normalizedBarcode = isWeighted
        ? normalizePluCode(rawBarcode ?? "", context.tenantPreset)
        : rawBarcode;
      if (isWeighted && !/^(?!00000)\d{5}$/.test(normalizedBarcode ?? "")) {
        throw new CatalogRuleViolationError(
          "Weighted items require a valid 5-digit non-zero PLU code.",
        );
      }
      await assertBarcodeIsNotCoupon(
        transaction,
        context.tenantId,
        normalizedBarcode,
      );
      const updatedItem = await repository.updateItem(
        itemId,
        version,
        {
          ...input,
          ...(input.barcode !== undefined || input.itemType !== undefined
            ? { barcode: normalizedBarcode }
            : {}),
          ...(isWeighted
            ? {
                trackStock: false,
                stockQuantity: 0,
                isGeneric: false,
                genericIcon: null,
              }
            : {}),
          ...(input.name
            ? { normalizedName: normalizeCatalogName(input.name) }
            : {}),
        },
        addonGroupIds ? [...new Set(addonGroupIds)] : undefined,
        input.categoryId !== current.categoryId ? input.categoryId : undefined,
      );
      if (!updatedItem) throw new CatalogConflictError("Item version conflict.");
      await recordMutation(transaction, context, {
        action: "catalog.item.updated",
        resourceType: "catalog_item",
        resourceId: updatedItem.id,
      });
      return updatedItem;
    });

    try {
      await withTenantTransaction(context, async (transaction) => {
        await searchProjectionSyncService.syncItem(
          transaction,
          context.tenantId,
          item,
        );
      });
    } catch (err) {
      console.warn("[catalog] Search projection sync failed for updated item:", err);
    }

    return item;
  }

  archiveItem(context: TenantContext, itemId: string, value: unknown) {
    const { version } = versionedArchiveInput(value);
    return this.updateItem(context, itemId, { version, status: "archived" });
  }

  createAddonGroup(context: TenantContext, value: unknown) {
    const input = addonGroupInputSchema.parse(value);
    return withTenantTransaction(context, async (transaction) => {
      const repository = new CatalogRepository(transaction, context.tenantId);
      await requireCatalogManagement(repository);
      const { options, ...group } = input;
      const withImage = await optionImages(repository, options);
      const created = await repository.createAddonGroup({ group, options });
      await recordMutation(transaction, context, {
        action: "catalog.addon_group.created",
        resourceType: "addon_group",
        resourceId: created.id,
      });
      return { ...created, options: created.options.map(withImage) };
    });
  }

  updateAddonGroup(context: TenantContext, groupId: string, value: unknown) {
    const { version, options, ...input } = addonGroupPatchSchema.parse(value);
    return withTenantTransaction(context, async (transaction) => {
      const repository = new CatalogRepository(transaction, context.tenantId);
      await requireCatalogManagement(repository);
      if (!(await repository.findAddonGroup(groupId))) {
        throw new CatalogNotFoundError("Add-on group not found.");
      }
      const withImage = await optionImages(repository, options ?? []);
      const updated = await repository.updateAddonGroup(
        groupId,
        version,
        input,
        options,
      );
      if (!updated)
        throw new CatalogConflictError("Add-on group version conflict.");
      await recordMutation(transaction, context, {
        action: "catalog.addon_group.updated",
        resourceType: "addon_group",
        resourceId: updated.id,
      });
      return "options" in updated ? { ...updated, options: updated.options.map(withImage) } : updated;
    });
  }

  archiveAddonGroup(context: TenantContext, groupId: string, value: unknown) {
    const { version } = versionedArchiveInput(value);
    return this.updateAddonGroup(context, groupId, {
      version,
      status: "archived",
    });
  }

  createCombo(context: TenantContext, value: unknown) {
    const input = comboInputSchema.parse(value);
    return withTenantTransaction(context, async (transaction) => {
      const repository = new CatalogRepository(transaction, context.tenantId);
      await requireCatalogManagement(repository);
      const category = await repository.findCategory(input.categoryId);
      const media = await repository.findMedia(input.imageAssetId);
      const items = await repository.findItems(
        input.items.map(({ itemId }) => itemId),
      );
      if (
        !category ||
        (input.imageAssetId && !media) ||
        items.length !== new Set(input.items.map(({ itemId }) => itemId)).size
      ) {
        throw new CatalogNotFoundError("Combo relationship not found.");
      }
      const groups = await repository.findAddonGroups(input.addonGroupIds);
      if (groups.length !== new Set(input.addonGroupIds).size) {
        throw new CatalogNotFoundError("Add-on group not found.");
      }
      if (input.status === "active") {
        assertPublishableCombo({
          categoryStatus: category.status,
          mediaStatus: media?.status,
          items: input.items.map((line) => ({
            status: items.find(({ id }) => id === line.itemId)!.status,
            quantity: line.quantity,
          })),
        });
      }
      const { items: itemInput, addonGroupIds, ...values } = input;
      const combo = await repository.createCombo(
        { ...values, normalizedName: normalizeCatalogName(input.name) },
        itemInput,
        [...new Set(addonGroupIds)],
      );
      await recordMutation(transaction, context, {
        action: "catalog.combo.created",
        resourceType: "catalog_combo",
        resourceId: combo.id,
      });
      return combo;
    });
  }

  updateCombo(context: TenantContext, comboId: string, value: unknown) {
    const { version, items, addonGroupIds, ...input } =
      comboPatchSchema.parse(value);
    return withTenantTransaction(context, async (transaction) => {
      const repository = new CatalogRepository(transaction, context.tenantId);
      await requireCatalogManagement(repository);
      const current = await repository.findCombo(comboId);
      if (!current) {
        throw new CatalogNotFoundError("Combo not found.");
      }
      const category = await repository.findCategory(
        input.categoryId ?? current.categoryId,
      );
      const imageAssetId =
        input.imageAssetId === undefined
          ? current.imageAssetId
          : input.imageAssetId;
      const media = await repository.findMedia(imageAssetId);
      if (!category || (imageAssetId && !media)) {
        throw new CatalogNotFoundError("Combo relationship not found.");
      }
      const values = {
        ...input,
        ...(input.name
          ? { normalizedName: normalizeCatalogName(input.name) }
          : {}),
      };
      let foundItems: Awaited<ReturnType<CatalogRepository["findItems"]>> = [];
      if (items) {
        foundItems = await repository.findItems(
          items.map(({ itemId }) => itemId),
        );
        if (
          foundItems.length !== new Set(items.map(({ itemId }) => itemId)).size
        ) {
          throw new CatalogNotFoundError("Combo item not found.");
        }
      }
      if (addonGroupIds) {
        const groups = await repository.findAddonGroups(addonGroupIds);
        if (groups.length !== new Set(addonGroupIds).size) {
          throw new CatalogNotFoundError("Add-on group not found.");
        }
      }
      if ((input.status ?? current.status) === "active") {
        const effectiveLines =
          items ?? (await repository.findComboItems(comboId));
        const effectiveCatalogItems = items
          ? foundItems
          : await repository.findItems(
              effectiveLines.map(({ itemId }) => itemId),
            );
        assertPublishableCombo({
          categoryStatus: category.status,
          mediaStatus: media?.status,
          items: effectiveLines.map((line) => ({
            status:
              effectiveCatalogItems.find(({ id }) => id === line.itemId)
                ?.status ?? "archived",
            quantity: line.quantity,
          })),
        });
      }
      const combo = await repository.updateCombo(
        comboId,
        version,
        values,
        items,
        addonGroupIds ? [...new Set(addonGroupIds)] : undefined,
      );
      if (!combo) throw new CatalogConflictError("Combo version conflict.");
      await recordMutation(transaction, context, {
        action: "catalog.combo.updated",
        resourceType: "catalog_combo",
        resourceId: combo.id,
      });
      return combo;
    });
  }

  archiveCombo(context: TenantContext, comboId: string, value: unknown) {
    const { version } = versionedArchiveInput(value);
    return this.updateCombo(context, comboId, { version, status: "archived" });
  }
}

export function catalogRequestId() {
  return randomUUID();
}
