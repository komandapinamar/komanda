import { and, eq, sql } from "drizzle-orm";
import { catalogItems, tenantLocations, tenantSettings, tenants } from "@/db/schema";
import type { TenantTransaction } from "@/db/tenant-transaction";
import { normalizeOpeningHours } from "@/features/tenancy/domain/opening-hours";
import type { PublicTenant } from "./public-tenant.service";

export function canTakeOrders(tenantId: string) {
  return sql<boolean>`exists (
    select 1 from ${tenantSettings} where ${tenantSettings.tenantId} = ${tenantId}
      and ${tenantSettings.salesEnabled}
  ) and exists (
    select 1 from ${catalogItems} where ${catalogItems.tenantId} = ${tenantId}
      and ${catalogItems.status} = 'active'
  )`;
}

// Re-read in the write transaction. A slug may have changed hands or sales
// may have been paused since the initial lookup or the cart response.
export async function currentOrderingState(tx: TenantTransaction, tenant: PublicTenant) {
  const [location] = await tx.select({
    salesEnabled: canTakeOrders(tenant.id),
    openingHours: tenantLocations.openingHours,
    timezone: tenantLocations.timezone,
  }).from(tenantLocations).where(and(
    eq(tenantLocations.tenantId, tenant.id),
    eq(tenantLocations.id, tenant.locationId),
    eq(tenantLocations.isPrimary, true),
    eq(tenantLocations.status, "active"),
    sql`exists (select 1 from ${tenants} where ${tenants.id} = ${tenant.id}
      and ${tenants.slug} = ${tenant.slug} and ${tenants.status} = 'active'
      and ${tenants.preset} = ${tenant.preset} and ${tenants.defaultCurrency} = ${tenant.currency})`,
  )).limit(1);
  if (!location?.salesEnabled) return null;
  return {
    openingHours: normalizeOpeningHours(location.openingHours),
    timezone: location.timezone,
  };
}
