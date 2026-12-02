import { DashboardViewport } from "@/features/analytics/web/DashboardViewport";
import { BackofficeChatPreview } from "@/features/analytics/web/BackofficeChatPreview";
import { getAdminNavItems } from "@/features/tenancy/web/admin-nav-items";
import { requireBackofficeTenant } from "@/features/identity/web/admin-render-session";
import { canAccess } from "@/lib/authorization/permissions";
import { createVerifiedTenantContext } from "@/lib/tenant-context/types";
import { AnalyticsService } from "@/features/analytics/application/analytics.service";
import Overview from "@/features/analytics/web/Overview";
import Link from "next/link";

export default async function TenantHomePage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  const authority = await requireBackofficeTenant((await params).tenantSlug);
  const { tenantId, tenantSlug } = authority.membership;

  if (!canAccess(authority.membership.role, "analytics")) {
    const links = getAdminNavItems(
      tenantSlug,
      authority.membership.role,
      authority.membership.tenantPreset,
    ).slice(1);
    return (
      <DashboardViewport compact>
        <h1 className="mb-5 text-2xl font-semibold">Inicio</h1>
        <div className="flex flex-wrap gap-3">
          {links.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="rounded-xl bg-white/10 px-4 py-3 hover:bg-white/15"
            >
              {item.label}
            </Link>
          ))}
        </div>
        <div className="mt-6 max-w-lg">
          <BackofficeChatPreview />
        </div>
      </DashboardViewport>
    );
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
    <DashboardViewport>
      <h1 className="sr-only">Inicio</h1>
      <Overview
        data={initialData}
        tenantId={tenantId}
      />
    </DashboardViewport>
  );
}
