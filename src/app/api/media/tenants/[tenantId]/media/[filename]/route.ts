import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { mediaAssets } from "@/db/schema";
import { withTenantIdTransaction } from "@/db/tenant-transaction";
import { objectStorageFromEnvironment } from "@/features/catalog/infrastructure/media.repository";

export async function GET(_request: Request, route: { params: Promise<{ tenantId: string; filename: string }> }) {
  const { tenantId, filename } = await route.params;
  const [assetId] = filename.split(".");
  if (process.env.OBJECT_STORAGE_PROVIDER !== "gcs" || !z.uuid().safeParse(tenantId).success || !z.uuid().safeParse(assetId).success) {
    return new Response(null, { status: 404 });
  }
  const key = `tenants/${tenantId}/media/${filename}`;
  const [asset] = await withTenantIdTransaction(tenantId, tx => tx.select({ key: mediaAssets.storageKey }).from(mediaAssets).where(and(
    eq(mediaAssets.tenantId, tenantId), eq(mediaAssets.id, assetId), eq(mediaAssets.storageKey, key), eq(mediaAssets.status, "ready"),
  )).limit(1));
  if (!asset) return new Response(null, { status: 404 });
  const url = await objectStorageFromEnvironment().createReadUrl(asset.key, 300);
  return new Response(null, { status: 307, headers: { Location: url, "Cache-Control": "private, no-store" } });
}
