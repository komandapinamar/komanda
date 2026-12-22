import "server-only";
import { withTenantTransaction, type TenantTransaction } from "@/db/tenant-transaction";
import { administrativeTenantContext } from "@/features/identity/web/tenant-authority";
import { canWriteCatalog } from "@/lib/authorization/permissions";
import { CatalogEntitlementDeniedError } from "../application/catalog.service";
import { CatalogRepository } from "../infrastructure/catalog.repository";

// Checking the tenant's subscription alone does not authorize an employee to
// view an unpublished original. Resolve the current membership on every call.
export async function withMediaManagement<T>(
  request: Request,
  tenantId: string,
  correlationId: string,
  action: (transaction: TenantTransaction) => Promise<T>,
) {
  const context = await administrativeTenantContext(request, tenantId, correlationId);
  if (context.actor.kind !== "user" || !canWriteCatalog(context.actor.role)) {
    throw new CatalogEntitlementDeniedError("Catalog management is unavailable.");
  }
  return withTenantTransaction(context, async (tx) => {
    if (!(await new CatalogRepository(tx, tenantId).hasCatalogEntitlement())) {
      throw new CatalogEntitlementDeniedError("Catalog management is unavailable.");
    }
    return action(tx);
  });
}
