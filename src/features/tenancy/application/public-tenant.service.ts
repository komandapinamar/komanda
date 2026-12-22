import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { tenantLocations, tenants, type TenantPreset } from "@/db/schema";
import { readSnapshot, withPlatformServiceTransaction, type TenantTransaction } from "@/db/tenant-transaction";
import { normalizeTenantSlug } from "@/features/provisioning/domain/provisioning.schemas";
import { parseConfirmedLocation } from "@/features/directory/utils/directory-maps";
import { normalizeOpeningHours, type OpeningHours } from "@/features/tenancy/domain/opening-hours";
import { measureCatalog } from "@/lib/observability/storefront";
import { canTakeOrders } from "./ordering-state";
import { publicOwnerNotice } from "./public-owner";
import { PublicationCache } from "./publication-cache";
import { loadPublication } from "./published-catalog";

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

type Publication = Awaited<ReturnType<typeof loadPublication>>;
// Next can bundle the API and Server Components separately within one process.
const processState = globalThis as typeof globalThis & {
  __komandaPublications?: PublicationCache<Publication>;
};
const publications = processState.__komandaPublications ??= new PublicationCache<Publication>();

// Resolve the current owner before setting the RLS tenant. Identity, the shared
// revision and every cache fill must be read from a single committed snapshot.
async function withStorefront<T>(
  slug: string,
  correlationId: string,
  checkOrdering: boolean,
  read: (tx: TenantTransaction, tenant: PublicTenant, revision: number, available: boolean) => Promise<T>,
) {
  const normalizedSlug = normalizeTenantSlug(slug);
  return withPlatformServiceTransaction(
    { serviceId: "public-tenant-resolver", correlationId },
    async (tx) => {
      const [resolved] = await tx.select({
        id: tenants.id,
        name: tenants.name,
        slug: tenants.slug,
        currency: tenants.defaultCurrency,
        preset: tenants.preset,
        revision: tenants.catalogRevision,
      }).from(tenants).where(and(
        eq(tenants.normalizedSlug, normalizedSlug),
        eq(tenants.status, "active"),
      )).limit(1);
      if (!resolved) throw new PublicTenantNotFoundError("Storefront not found.");
      const { revision, ...tenant } = resolved;
      await tx.execute(sql`select set_config('app.tenant_id', ${tenant.id}, true),
        set_config('app.service_id', '', true)`);
      const [location] = await tx.select({
        locationId: tenantLocations.id,
        timezone: tenantLocations.timezone,
        openingHours: tenantLocations.openingHours,
        available: checkOrdering ? canTakeOrders(tenant.id) : sql<boolean>`false`,
      }).from(tenantLocations)
        .where(and(
          eq(tenantLocations.tenantId, tenant.id),
          eq(tenantLocations.isPrimary, true),
          eq(tenantLocations.status, "active"),
        )).limit(1);
      if (!location) throw new PublicTenantNotFoundError("Storefront not found.");
      return read(tx, {
        ...tenant,
        locationId: location.locationId,
        openingHours: normalizeOpeningHours(location.openingHours),
        timezone: location.timezone,
      }, revision, location.available);
    },
    readSnapshot,
  );
}

export class PublicTenantService {
  constructor(private readonly cache = publications) {}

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
            entry: tenants.publicDirectoryEntry,
          })
          .from(tenants)
          .where(and(eq(tenants.status, "active"), isNotNull(tenants.publicDirectoryEntry)))
          .orderBy(asc(tenants.name));

        return activeTenants.flatMap(({ entry, ...tenant }) => {
          const location = parseConfirmedLocation(entry?.address);
          if (!entry || !location) return [];
          return [{
            ...tenant,
            locationName: entry.locationName,
            locationAddress: location.formattedAddress,
            mapQuery: `${location.lat},${location.lng}`,
            lat: location.lat,
            lng: location.lng,
            categoriesCount: entry.categoriesCount,
            contactPhone: entry.contactPhone,
            openingHours: normalizeOpeningHours(entry.openingHours),
          }];
        });
      },
    );
  }

  async listDirectoryListing(tenantIds: string[]): Promise<Record<string, boolean>> {
    if (tenantIds.length === 0) return {};
    return withPlatformServiceTransaction(
      { serviceId: "public-directory-listing", correlationId: randomUUID() },
      async (transaction) => {
        const rows = await transaction.select({
          id: tenants.id, entry: tenants.publicDirectoryEntry,
        }).from(tenants).where(and(eq(tenants.status, "active"), inArray(tenants.id, tenantIds)));
        const visible = new Set(rows.filter(({ entry }) => parseConfirmedLocation(entry?.address)).map(({ id }) => id));
        return Object.fromEntries(tenantIds.map((id) => [id, visible.has(id)]));
      },
    );
  }

  async resolve(slug: string): Promise<PublicTenant> {
    return withStorefront(slug, randomUUID(), false, async (_, tenant) => tenant);
  }

  async catalog(slug: string, { includeOwnerNotice = false }: { includeOwnerNotice?: boolean } = {}) {
    const variant = includeOwnerNotice ? "menu" : "api";
    const correlationId = randomUUID();
    return measureCatalog(variant, correlationId, (timing) =>
      withStorefront(slug, correlationId, true, async (tx, tenant, revision, orderingAvailable) => {
        timing.tenantId = tenant.id;
        timing.revision = revision;
        const lookup = this.cache.get(tenant.id, revision, variant, () => loadPublication(tx, tenant.id));
        timing.cache = lookup.result;
        const { menuTheme, categories } = await lookup.value;
        const schedule: Pick<PublicTenant, "openingHours" | "timezone"> = {
          openingHours: tenant.openingHours ?? {},
          timezone: tenant.timezone ?? "America/Argentina/Buenos_Aires",
        };
        const settings = { menuTheme, orderingAvailable, preset: tenant.preset, ...schedule };
        return {
          tenant: {
            name: tenant.name,
            slug: tenant.slug,
            ...(includeOwnerNotice && { id: tenant.id, ownerNotice: publicOwnerNotice(tenant) }),
            currency: tenant.currency,
            ...settings,
          },
          ...settings,
          revision,
          categories,
        };
      }),
    );
  }
}
