import { notFound } from "next/navigation";
import { requireBackofficeTenant } from "@/features/identity/web/admin-render-session";
import { canAccess } from "@/lib/authorization/permissions";
import { createVerifiedTenantContext } from "@/lib/tenant-context/types";
import { AnalyticsService } from "@/features/analytics/application/analytics.service";
import type { DashboardAnalyticsData } from "@/features/analytics/web/analytics-types";
import { AnalyticsShell } from "@/features/tenancy/web/shells/analytics-shell";

export default async function TenantAnalyticsPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  const authority = await requireBackofficeTenant((await params).tenantSlug);
  const { tenantId } = authority.membership;

  if (!canAccess(authority.membership.role, "analytics")) {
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

  const initialData = await new AnalyticsService().getDashboardMetrics({
    context,
  });

  return (
    <main className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
      <AnalyticsShell
        tenantId={tenantId}
        initialData={initialData as DashboardAnalyticsData}
      />
    </main>
  );
}
