import { and, eq, sql } from "drizzle-orm";
import { tenantLocations, tenantSettings, tenants } from "@/db/schema";
import { withTenantTransaction } from "@/db/tenant-transaction";
import type { PublicTenant } from "@/features/tenancy/application/public-tenant.service";
import { normalizeOpeningHours } from "@/features/tenancy/domain/opening-hours";
import { createVerifiedTenantContext } from "@/lib/tenant-context/types";
import { kitchenSnapshot, type KitchenSnapshot } from "../domain/kitchen-pace";
import { isOpenAt } from "../domain/order-scheduling";
import { kitchenSamples } from "../infrastructure/kitchen-pace";

export async function readKitchenPace(
  tenant: PublicTenant,
  correlationId: string,
): Promise<KitchenSnapshot> {
  const context = createVerifiedTenantContext({
    tenantId: tenant.id,
    locationId: tenant.locationId,
    correlationId,
    source: "public",
    actor: { kind: "anonymous", tenantSlug: tenant.slug },
  });

  return withTenantTransaction(context, async transaction => {
    // A public stream can outlive a settings change or a shift. Never hold a
    // connection between snapshots or wait on a blocked kitchen table.
    await transaction.execute(sql`set local statement_timeout = '1500ms'`);
    const [location] = await transaction
      .select({ hours: tenantLocations.openingHours, timezone: tenantLocations.timezone })
      .from(tenants)
      .innerJoin(tenantLocations, eq(tenantLocations.tenantId, tenants.id))
      .innerJoin(tenantSettings, eq(tenantSettings.tenantId, tenants.id))
      .where(and(
        eq(tenants.id, tenant.id),
        eq(tenants.slug, tenant.slug),
        eq(tenants.status, "active"),
        eq(tenants.preset, "gastronomy"),
        eq(tenantLocations.id, tenant.locationId),
        eq(tenantLocations.isPrimary, true),
        eq(tenantLocations.status, "active"),
        eq(tenantSettings.menuTheme, "reels"),
        eq(tenantSettings.salesEnabled, true),
      ))
      .limit(1);

    if (!location || !isOpenAt(new Date(), normalizeOpeningHours(location.hours), location.timezone)) {
      return { items: {} };
    }
    return kitchenSnapshot(await kitchenSamples(transaction, tenant.id, tenant.locationId));
  });
}
