import { randomUUID } from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";
import {
  addonGroups,
  addonOptions,
  catalogCategories,
  catalogCombos,
  catalogItems,
  comboAddonGroups,
  comboItems,
  itemAddonGroups,
  mediaAssets,
  tenantLocations,
  tenantSettings,
  tenants,
  type TenantPreset,
} from "@/db/schema";
import { alias } from "drizzle-orm/pg-core";
import {
  withPlatformServiceTransaction,
  withTenantTransaction,
} from "@/db/tenant-transaction";
import { normalizeTenantSlug } from "@/features/provisioning/domain/provisioning.schemas";
import { createVerifiedTenantContext } from "@/lib/tenant-context/types";
import { parseConfirmedLocation } from "@/features/directory/utils/directory-maps";
import {
  normalizeOpeningHours,
  type OpeningHours,
} from "@/features/tenancy/domain/opening-hours";
import { fetchTenantReadiness } from "./tenant-readiness.service";
import { publicOwnerNotice } from "./public-owner";

export class PublicTenantNotFoundError extends Error {}

export type PublicTenant = {
  id: string;
  name: string;
  slug: string;
  currency: string;
  locationId: string;
  preset: TenantPreset;
  openingHours?: OpeningHours;
  timezone?: string;
};

export type PublicDirectoryTenant = {
  id: string;
  name: string;
  slug: string;
  currency: string;
  locationName: string | null;
  locationAddress: string | null;
  lat: number;
  lng: number;
  mapQuery: string;
  categoriesCount: number;
  contactPhone: string | null;
  openingHours: OpeningHours;
};

export class PublicTenantService {
  async listActiveDirectory(): Promise<PublicDirectoryTenant[]> {
    return withPlatformServiceTransaction(
      { serviceId: "public-directory-resolver", correlationId: randomUUID() },
      async (transaction) => {
        const activeTenants = await transaction
          .select({
            id: tenants.id,
            name: tenants.name,
            slug: tenants.slug,
            currency: tenants.defaultCurrency,
          })
          .from(tenants)
          .where(eq(tenants.status, "active"))
          .orderBy(asc(tenants.name));

        const results: PublicDirectoryTenant[] = [];

        for (const tenant of activeTenants) {
          await transaction.execute(
            sql`select set_config('app.tenant_id', ${tenant.id}, true)`,
          );

          const eligibility = await fetchTenantReadiness(transaction, tenant.id);
          if (!eligibility.orderingAvailable) {
            continue;
          }

          const confirmedLocation = parseConfirmedLocation(eligibility.primaryLocation?.address);
          if (!confirmedLocation) continue;

          const categories = await transaction
            .select({ id: catalogCategories.id })
            .from(catalogCategories)
            .where(
              and(
                eq(catalogCategories.tenantId, tenant.id),
                eq(catalogCategories.status, "active"),
              ),
            );

          results.push({
            id: tenant.id,
            name: tenant.name,
            slug: tenant.slug,
            currency: tenant.currency,
            locationName: eligibility.primaryLocation?.name ?? null,
            locationAddress: confirmedLocation.formattedAddress,
            mapQuery: `${confirmedLocation.lat},${confirmedLocation.lng}`,
            lat: confirmedLocation.lat,
            lng: confirmedLocation.lng,
            categoriesCount: categories.length,
            contactPhone: eligibility.contactPhone,
            openingHours: eligibility.primaryLocation?.openingHours ?? {},
          });
        }

        return results;
      },
    );
  }

  /**
   * Returns the real directory visibility for the given tenants. A tenant that
   * is `active` in the database can still be absent from the public page when
   * it has no confirmed location or is missing an ordering requirement.
   */
  async listDirectoryListing(
    tenantIds: string[],
  ): Promise<Record<string, boolean>> {
    if (tenantIds.length === 0) return {};

    return withPlatformServiceTransaction(
      { serviceId: "public-directory-listing", correlationId: randomUUID() },
      async (transaction) => {
        const listing: Record<string, boolean> = {};

        for (const tenantId of tenantIds) {
          await transaction.execute(
            sql`select set_config('app.tenant_id', ${tenantId}, true)`,
          );
          try {
            const eligibility = await fetchTenantReadiness(transaction, tenantId);
            const confirmedLocation = parseConfirmedLocation(
              eligibility.primaryLocation?.address,
            );
            listing[tenantId] =
              eligibility.orderingAvailable && confirmedLocation !== null;
          } catch {
            listing[tenantId] = false;
          }
        }

        return listing;
      },
    );
  }

  async resolve(slug: string): Promise<PublicTenant> {
    const normalizedSlug = normalizeTenantSlug(slug);
    const tenant = await withPlatformServiceTransaction(
      { serviceId: "public-tenant-resolver", correlationId: randomUUID() },
      async (transaction) => {
        const [resolved] = await transaction
          .select()
          .from(tenants)
          .where(
            and(
              eq(tenants.normalizedSlug, normalizedSlug),
              eq(tenants.status, "active"),
            ),
          )
          .limit(1);
        if (!resolved) return null;
        await transaction.execute(
          // Resolution is complete; the location lookup is now tenant scoped.
          sql`select set_config('app.tenant_id', ${resolved.id}, true)`,
        );
        const [location] = await transaction
          .select()
          .from(tenantLocations)
          .where(
            and(
              eq(tenantLocations.tenantId, resolved.id),
              eq(tenantLocations.isPrimary, true),
              eq(tenantLocations.status, "active"),
            ),
          )
          .limit(1);
        return location ? { resolved, location } : null;
      },
    );
    if (!tenant) throw new PublicTenantNotFoundError("Storefront not found.");
    return {
      id: tenant.resolved.id,
      name: tenant.resolved.name,
      slug: tenant.resolved.slug,
      currency: tenant.resolved.defaultCurrency,
      locationId: tenant.location.id,
      preset: (tenant.resolved.preset ?? "gastronomy") as TenantPreset,
      openingHours: normalizeOpeningHours(tenant.location.openingHours),
      timezone: tenant.location.timezone,
    };
  }

  async catalog(slug: string, { includeOwnerNotice = false }: { includeOwnerNotice?: boolean } = {}) {
    const tenant = await this.resolve(slug);
    const context = createVerifiedTenantContext({
      tenantId: tenant.id,
      correlationId: randomUUID(),
      source: "public",
      actor: { kind: "anonymous", tenantSlug: tenant.slug },
    });
    return withTenantTransaction(context, async (transaction) => {
      const videoMediaAssets = alias(mediaAssets, "video_media_assets");

      const [
        settingsResult,
        eligibility,
        categories,
        items,
        combos,
        groups,
        options,
        itemGroups,
        comboLines,
        comboGroups,
      ] = await Promise.all([
        transaction
          .select({ menuTheme: tenantSettings.menuTheme })
          .from(tenantSettings)
          .where(eq(tenantSettings.tenantId, tenant.id))
          .limit(1),
        fetchTenantReadiness(transaction, tenant.id),
        transaction
          .select()
          .from(catalogCategories)
          .where(
            and(
              eq(catalogCategories.tenantId, tenant.id),
              eq(catalogCategories.status, "active"),
            ),
          )
          .orderBy(asc(catalogCategories.sortOrder), asc(catalogCategories.name), asc(catalogCategories.id)),
        transaction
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
              eq(catalogItems.tenantId, tenant.id),
              eq(catalogItems.status, "active"),
            ),
          )
          .orderBy(asc(catalogItems.sortOrder), asc(catalogItems.name), asc(catalogItems.id)),
        transaction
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
              eq(catalogCombos.tenantId, tenant.id),
              eq(catalogCombos.status, "active"),
            ),
          )
          .orderBy(asc(catalogCombos.name)),
        transaction
          .select()
          .from(addonGroups)
          .where(
            and(eq(addonGroups.tenantId, tenant.id), eq(addonGroups.status, "active")),
          ),
        transaction
          .select({ option: addonOptions, imageUrl: mediaAssets.publicUrl })
          .from(addonOptions)
          .leftJoin(mediaAssets, and(
            eq(mediaAssets.tenantId, addonOptions.tenantId),
            eq(mediaAssets.id, addonOptions.imageAssetId),
            eq(mediaAssets.status, "ready"),
          ))
          .where(
            and(eq(addonOptions.tenantId, tenant.id), eq(addonOptions.status, "active")),
          )
          .orderBy(asc(addonOptions.sortOrder), asc(addonOptions.name)),
        transaction
          .select()
          .from(itemAddonGroups)
          .where(eq(itemAddonGroups.tenantId, tenant.id))
          .orderBy(asc(itemAddonGroups.sortOrder)),
        transaction
          .select()
          .from(comboItems)
          .where(eq(comboItems.tenantId, tenant.id))
          .orderBy(asc(comboItems.sortOrder)),
        transaction
          .select()
          .from(comboAddonGroups)
          .where(eq(comboAddonGroups.tenantId, tenant.id))
          .orderBy(asc(comboAddonGroups.sortOrder)),
      ]);

      const menuTheme = settingsResult[0]?.menuTheme ?? "classic";
      const openingHours =
        eligibility.primaryLocation?.openingHours ?? tenant.openingHours ?? {};
      const timezone = tenant.timezone ?? "America/Argentina/Buenos_Aires";

      const scheduleProps: { openingHours?: OpeningHours; timezone?: string } = {
        openingHours,
        timezone,
      };

      const linkedGroups = (links: Array<{ addonGroupId: string }>) =>
        links.flatMap(({ addonGroupId }) => {
          const group = groups.find(({ id }) => id === addonGroupId);
          if (!group) return [];
          return [
            {
              ...group,
              options: options
                .filter(({ option }) => option.groupId === group.id)
                .map(({ option, imageUrl }) => ({ ...option, imageUrl })),
            },
          ];
        });

      return {
        tenant: {
          name: tenant.name,
          slug: tenant.slug,
          ...(includeOwnerNotice && { ownerNotice: publicOwnerNotice(tenant) }),
          currency: tenant.currency,
          menuTheme,
          orderingAvailable: eligibility.orderingAvailable,
          preset: tenant.preset,
          ...scheduleProps,
        },
        menuTheme,
        orderingAvailable: eligibility.orderingAvailable,
        preset: tenant.preset,
        ...scheduleProps,
        revision: Math.max(
          1,
          ...categories.map(({ version }) => version),
          ...items.map(({ item }) => item.version),
          ...combos.map(({ combo }) => combo.version),
        ),
        categories: categories.map((category) => ({
          id: category.id,
          name: category.name,
          items: items
            .filter(({ item }) => item.categoryId === category.id)
            .map(({ item, media, videoMedia }) => ({
              ...item,
              imageUrl: media?.status === "ready" ? media.publicUrl : null,
              videoUrl:
                videoMedia?.status === "ready" ? (videoMedia.publicUrl ?? null) : null,
              addonGroups: linkedGroups(
                itemGroups.filter(({ itemId }) => itemId === item.id),
              ),
            })),
          combos: combos
            .filter(({ combo }) => {
              if (combo.categoryId !== category.id) return false;
              const lines = comboLines.filter(({ comboId }) => comboId === combo.id);
              return (
                lines.length > 0 &&
                lines.every((line) =>
                  items.some(({ item }) => item.id === line.itemId),
                )
              );
            })
            .map(({ combo, media }) => ({
              ...combo,
              imageUrl: media?.status === "ready" ? media.publicUrl : null,
              items: comboLines.filter(({ comboId }) => comboId === combo.id),
              addonGroups: linkedGroups(
                comboGroups.filter(({ comboId }) => comboId === combo.id),
              ),
            })),
        })),
      };
    });
  }
}
