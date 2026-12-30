import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { mediaAssets, tenantLocations, tenants } from "@/db/schema";
import { withTenantIdTransaction } from "@/db/tenant-transaction";
import {
  IMAGE_WIDTHS, imageVersion, mediaTag, mediaUrl, variantKey,
} from "@/features/catalog/domain/published-media";
import { matchesETag } from "@/lib/http/conditional-get";
import type { ObjectStorage } from "@/lib/object-storage/object-storage";
import { buildTenantStorageKey } from "@/lib/object-storage/media-keys";
import { prepareMedia } from "./image-variants";
import { needsPublication, objectStorageFromEnvironment, savePublication } from "./media.repository";

export const privateMediaHeaders = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};

function unavailable(status = 404) {
  return new Response(null, { status, headers: privateMediaHeaders });
}

// Only the active menu can grant anonymous access. A ready upload, a draft,
// an archived category or an invalid combo is never enough on its own.
async function publishedAsset(tenantId: string, assetId: string) {
  if (!z.uuid().safeParse(tenantId).success || !z.uuid().safeParse(assetId).success) return null;
  const [row] = await withTenantIdTransaction(tenantId, (tx) =>
    tx.select({ asset: mediaAssets }).from(mediaAssets)
      .innerJoin(tenants, eq(tenants.id, mediaAssets.tenantId))
      .innerJoin(tenantLocations, eq(tenantLocations.tenantId, tenants.id))
      .where(and(
        eq(mediaAssets.tenantId, tenantId),
        eq(mediaAssets.id, assetId),
        eq(mediaAssets.status, "ready"),
        eq(tenants.status, "active"),
        eq(tenantLocations.isPrimary, true),
        eq(tenantLocations.status, "active"),
        sql`(
          exists (
            select 1 from catalog_items i
            join catalog_categories c on c.tenant_id = i.tenant_id and c.id = i.category_id
            where i.tenant_id = ${tenantId} and i.status = 'active' and c.status = 'active'
              and (i.image_asset_id = ${assetId} or i.video_asset_id = ${assetId})
          ) or exists (
            select 1 from addon_options o
            join addon_groups g on g.tenant_id = o.tenant_id and g.id = o.group_id
            join item_addon_groups link on link.tenant_id = g.tenant_id and link.addon_group_id = g.id
            join catalog_items i on i.tenant_id = link.tenant_id and i.id = link.item_id
            join catalog_categories c on c.tenant_id = i.tenant_id and c.id = i.category_id
            where o.tenant_id = ${tenantId} and o.image_asset_id = ${assetId}
              and o.status = 'active' and g.status = 'active' and i.status = 'active' and c.status = 'active'
          ) or exists (
            select 1 from catalog_combos b
            join catalog_categories c on c.tenant_id = b.tenant_id and c.id = b.category_id
            where b.tenant_id = ${tenantId} and b.status = 'active' and c.status = 'active'
              and b.image_asset_id = ${assetId}
              and exists (select 1 from combo_items ci
                where ci.tenant_id = b.tenant_id and ci.combo_id = b.id)
              and not exists (
                select 1 from combo_items ci
                join catalog_items i on i.tenant_id = ci.tenant_id and i.id = ci.item_id
                where ci.tenant_id = b.tenant_id and ci.combo_id = b.id and i.status <> 'active'
              )
          )
        )`,
      )).limit(1),
  );
  const asset = row?.asset;
  if (!asset || asset.storageKey !== buildTenantStorageKey(tenantId, asset.id, asset.mimeType)) return null;
  return asset;
}

export type ImageParams = { tenantId: string; assetId: string; version: string; filename: string };

export async function publicImage(
  request: Request,
  { tenantId, assetId, version, filename }: ImageParams,
  getStorage: () => Promise<ObjectStorage> = objectStorageFromEnvironment,
) {
  const width = IMAGE_WIDTHS.find((size) => filename === size + ".webp");
  if (!width || !/^v\d+-[a-f0-9]{64}$/.test(version)) return unavailable();
  const asset = await publishedAsset(tenantId, assetId);
  if (!asset?.mimeType.startsWith("image/") || imageVersion(asset) !== version) return unavailable();
  const headers = {
    "Cache-Control": "public, max-age=60, s-maxage=60, must-revalidate",
    "Cache-Tag": mediaTag(tenantId),
    "Content-Type": "image/webp",
    "X-Content-Type-Options": "nosniff",
    ETag: `W/"${version}-${width}"`,
  };
  if (matchesETag(request, headers.ETag)) return new Response(null, { status: 304, headers });
  try {
    const storage = await getStorage();
    if (needsPublication(asset)) {
      // Old rows can be requested while the bulk migration is still running.
      await prepareMedia(asset, storage);
      await withTenantIdTransaction(tenantId, (tx) => savePublication(tx, asset));
      const current = await publishedAsset(tenantId, assetId);
      if (!current || imageVersion(current) !== version) return unavailable();
    }
    const bytes = await storage.readObject(variantKey(asset, width), 10 * 1024 * 1024);
    return new Response(new Uint8Array(bytes), { headers });
  } catch {
    return unavailable(503);
  }
}

export async function legacyMedia(tenantId: string, filename: string) {
  const [assetId] = filename.split(".");
  const asset = await publishedAsset(tenantId, assetId);
  if (!asset || asset.storageKey !== `tenants/${tenantId}/media/${filename}`) return unavailable();
  const location = asset.mimeType.startsWith("image/")
    ? mediaUrl(asset)
    : await (await objectStorageFromEnvironment()).createReadUrl(asset.storageKey, 300);
  return new Response(null, {
    status: 307,
    headers: { ...privateMediaHeaders, Location: location },
  });
}
