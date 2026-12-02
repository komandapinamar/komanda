import { BackofficeChatPreview } from "@/features/analytics/web/BackofficeChatPreview";
import { getAdminNavItems } from "@/features/tenancy/web/admin-nav-items";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { adminRenderSession } from "@/features/identity/web/admin-render-session";
import { SESSION_COOKIE_NAME } from "@/features/identity/web/session-cookie";
import { canAccess } from "@/lib/authorization/permissions";
import { createVerifiedTenantContext } from "@/lib/tenant-context/types";
import { AnalyticsService } from "@/features/analytics/application/analytics.service";
import Overview from "@/features/analytics/web/Overview";
import Link from "next/link";

export default async function TenantHomePage({
  params,
}: {
  params: Promise<{ tenantId: string }>;
}) {
  const { tenantId } = await params;
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  if (!token) redirect("/login");

  let authority;
  try {
    authority = await adminRenderSession.authorizeTenant(token, tenantId);
  } catch {
    notFound();
  }

  if (!canAccess(authority.membership.role, "analytics")) {
    const links = getAdminNavItems(
      tenantId,
      authority.membership.role,
      authority.membership.tenantPreset,
    ).slice(1);
    return (
      <main className="mx-auto max-w-screen-2xl px-4 pb-8 sm:px-8">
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
      </main>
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
    <main className="mx-auto max-w-screen-2xl space-y-4 px-4 pb-8 sm:px-8">
      <h1 className="sr-only">Inicio</h1>
      <Overview
        data={initialData}
        periodControl={
          <Link
            href={`/admin/${tenantId}/analytics`}
            className="rounded-full bg-white/35 px-3 py-2 text-sm font-medium hover:bg-white/55"
          >
            Últimos 7 días · Analítica
          </Link>
        }
      />
    </main>
  );
}
