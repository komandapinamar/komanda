import { and, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { tenantLocations } from "@/db/schema";
import { withTenantTransaction } from "@/db/tenant-transaction";
import { requireBackofficeTenant } from "@/features/identity/web/admin-render-session";
import { canAccess } from "@/lib/authorization/permissions";
import { PrintingIntegrationPanel } from "@/features/printing/web/PrintingIntegrationPanel";
import { createVerifiedTenantContext } from "@/lib/tenant-context/types";

export default async function TenantPrintingIntegrationPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  const authority = await requireBackofficeTenant((await params).tenantSlug);
  const { tenantId } = authority.membership;
  if (!canAccess(authority.membership.role, "configuracion")) {
    notFound();
  }
  const context = createVerifiedTenantContext({
    tenantId,
    correlationId: crypto.randomUUID(),
    source: "administrative",
    actor: {
      kind: "user",
      userId: authority.session.userId,
      membershipId: authority.membership.id,
      role: authority.membership.role,
    },
  });
  const [location] = await withTenantTransaction(context, (transaction) =>
    transaction
      .select({ id: tenantLocations.id })
      .from(tenantLocations)
      .where(
        and(
          eq(tenantLocations.tenantId, tenantId),
          eq(tenantLocations.isPrimary, true),
          eq(tenantLocations.status, "active"),
        ),
      )
      .limit(1),
  );
  if (!location) notFound();

  return (
    <main className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
      <h1 className="sr-only">Agente de impresión térmica</h1>
      <PrintingIntegrationPanel tenantId={tenantId} locationId={location.id} />
    </main>
  );
}
