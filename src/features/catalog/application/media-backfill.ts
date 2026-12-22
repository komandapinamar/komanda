import "server-only";
import { randomUUID } from "node:crypto";
import { and, asc, eq, gt } from "drizzle-orm";
import { mediaAssets, tenants } from "@/db/schema";
import { withPlatformServiceTransaction, withTenantIdTransaction } from "@/db/tenant-transaction";
import { prepareMedia } from "@/features/catalog/infrastructure/image-variants";
import {
  needsPublication, objectStorageFromEnvironment, savePublication,
} from "@/features/catalog/infrastructure/media.repository";

export async function backfillMedia(
  { apply, tenantId }: { apply: boolean; tenantId?: string },
  getStorage = objectStorageFromEnvironment,
) {
  const businesses = await withPlatformServiceTransaction(
    { serviceId: "media-backfill", correlationId: randomUUID() },
    (tx) => tx.select({ id: tenants.id }).from(tenants)
      .where(tenantId ? eq(tenants.id, tenantId) : undefined).orderBy(asc(tenants.id)),
  );
  const counts = { checked: 0, outdated: 0, migrated: 0, failed: 0 };
  for (const { id } of businesses) {
    let cursor: string | undefined;
    for (;;) {
      const page = await withTenantIdTransaction(id, (tx) =>
        tx.select().from(mediaAssets).where(and(
          eq(mediaAssets.tenantId, id), eq(mediaAssets.status, "ready"),
          cursor ? gt(mediaAssets.id, cursor) : undefined,
        )).orderBy(asc(mediaAssets.id)).limit(50),
      );
      if (!page.length) break;
      for (const asset of page) {
        counts.checked++;
        try {
          if (!needsPublication(asset)) continue;
          counts.outdated++;
          if (!apply) continue;
          await prepareMedia(asset, await getStorage());
          await withTenantIdTransaction(id, (tx) => savePublication(tx, asset));
          counts.migrated++;
        } catch {
          counts.failed++;
        }
      }
      cursor = page.at(-1)!.id;
    }
  }
  return counts;
}
