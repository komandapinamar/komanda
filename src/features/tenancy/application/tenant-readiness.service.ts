import "server-only";

import { and, eq, sql } from "drizzle-orm";
import {
  catalogCategories,
  catalogItems,
  integrationAccounts,
  tenantLocations,
  tenants,
  tenantSettings,
} from "@/db/schema";
import type { TenantTransaction } from "@/db/tenant-transaction";
import { withTenantTransaction } from "@/db/tenant-transaction";
import type {
  LiveMembership,
  SessionIdentity,
} from "@/features/identity/application/session.service";
import { createVerifiedTenantContext } from "@/lib/tenant-context/types";
import { parseConfirmedLocation } from "@/features/directory/utils/directory-maps";
import {
  normalizeOpeningHours,
  type OpeningHours,
} from "@/features/tenancy/domain/opening-hours";

export type TenantReadinessCheck = {
  code: string;
  complete: boolean;
  requiredForActivation: boolean;
};

export type TenantEligibilityResult = {
  ready: boolean;
  orderingAvailable: boolean;
  checks: TenantReadinessCheck[];
  tenant: {
    id: string;
    name: string;
    slug: string;
    normalizedSlug: string;
    defaultCurrency: string;
    status: "onboarding" | "active" | "suspended";
  };
  primaryLocation: {
    id: string;
    name: string;
    address: unknown;
    openingHours: OpeningHours;
  } | null;
  salesEnabled: boolean;
  contactPhone: string | null;
};

async function hasPublishedItem(transaction: TenantTransaction, tenantId: string) {
  const [publishedItem] = await transaction
    .select({ id: catalogItems.id })
    .from(catalogItems)
    .where(
      and(
        eq(catalogItems.tenantId, tenantId),
        eq(catalogItems.status, "active"),
      ),
    )
    .limit(1);
  return Boolean(publishedItem);
}

export async function fetchTenantReadiness(
  transaction: TenantTransaction,
  tenantId: string,
): Promise<TenantEligibilityResult> {
  const [tenant] = await transaction
    .select({
      id: tenants.id,
      name: tenants.name,
      slug: tenants.slug,
      normalizedSlug: tenants.normalizedSlug,
      defaultCurrency: tenants.defaultCurrency,
      status: tenants.status,
    })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);

  if (!tenant) throw new Error("Tenant readiness is unavailable.");

  const [location] = await transaction
    .select({
      id: tenantLocations.id,
      name: tenantLocations.name,
      address: tenantLocations.address,
      openingHours: tenantLocations.openingHours,
    })
    .from(tenantLocations)
    .where(
      and(
        eq(tenantLocations.tenantId, tenantId),
        eq(tenantLocations.isPrimary, true),
        eq(tenantLocations.status, "active"),
      ),
    )
    .limit(1);

  const publishedItem = await hasPublishedItem(transaction, tenantId);

  const [paymentIntegration] = await transaction
    .select({ id: integrationAccounts.id })
    .from(integrationAccounts)
    .where(
      and(
        eq(integrationAccounts.tenantId, tenantId),
        eq(integrationAccounts.provider, "mercadopago"),
        eq(integrationAccounts.status, "active"),
      ),
    )
    .limit(1);

  const [settings] = await transaction
    .select({
      salesEnabled: tenantSettings.salesEnabled,
      contactPhone: tenantSettings.contactPhone,
    })
    .from(tenantSettings)
    .where(eq(tenantSettings.tenantId, tenantId))
    .limit(1);

  const checks: TenantReadinessCheck[] = [
    {
      code: "public_slug",
      complete: Boolean(tenant.normalizedSlug && tenant.normalizedSlug.length > 0),
      requiredForActivation: false,
    },
    {
      code: "primary_location",
      complete: Boolean(location) && parseConfirmedLocation(location?.address) !== null,
      requiredForActivation: false,
    },
    {
      code: "published_item",
      complete: publishedItem,
      requiredForActivation: true,
    },
    {
      code: "payment_connected",
      complete: Boolean(paymentIntegration),
      requiredForActivation: false,
    },
  ];

  const ready = checks
    .filter((check) => check.requiredForActivation)
    .every((check) => check.complete);

  const salesEnabled = settings?.salesEnabled ?? false;
  const orderingAvailable = tenant.status === "active" && salesEnabled && ready;

  return {
    ready,
    orderingAvailable,
    checks,
    tenant,
    primaryLocation: location
      ? {
          id: location.id,
          name: location.name,
          address: location.address,
          openingHours: normalizeOpeningHours(location.openingHours),
        }
      : null,
    salesEnabled,
    contactPhone: settings?.contactPhone ?? null,
  };
}

export class TenantReadinessService {
  private context(session: SessionIdentity, membership: LiveMembership) {
    return createVerifiedTenantContext({
      tenantId: membership.tenantId,
      correlationId: crypto.randomUUID(),
      source: "administrative",
      actor: {
        kind: "user",
        userId: session.userId,
        membershipId: membership.id,
        role: membership.role,
      },
    });
  }

  menuStatus(session: SessionIdentity, membership: LiveMembership) {
    const { tenantId } = membership;
    return withTenantTransaction(this.context(session, membership), async (transaction) => {
      const [status] = await transaction.select({
        hasItems: sql<boolean>`exists (select 1 from ${catalogItems}
          where ${catalogItems.tenantId} = ${tenantId} and ${catalogItems.status} = 'active')`,
        hasMenu: sql<boolean>`exists (select 1 from ${catalogCategories}
          where ${catalogCategories.tenantId} = ${tenantId} and ${catalogCategories.status} = 'active')`,
      }).from(tenants).where(eq(tenants.id, tenantId));
      return status ?? { hasItems: false, hasMenu: false };
    });
  }

  async get(session: SessionIdentity, membership: LiveMembership) {
    const context = this.context(session, membership);
    return withTenantTransaction(context, async (transaction) => {
      const eligibility = await fetchTenantReadiness(transaction, membership.tenantId);
      return {
        ready: eligibility.ready,
        checks: eligibility.checks,
      };
    });
  }
}
