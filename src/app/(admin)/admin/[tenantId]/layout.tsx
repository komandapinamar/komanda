import { buildStorefrontUrl } from "@/features/tenancy/utils/storefront-url";
import { BusinessWelcome } from "@/features/tenancy/web/BusinessWelcome";
import fitStyles from "@/features/analytics/web/DashboardViewport.module.css";
import { RiArrowDownSLine, RiStore2Line } from "@remixicon/react";
import {
  getAdminNavItems,
  getBusinessEntryHref,
} from "@/features/tenancy/web/admin-nav-items";
import { BackofficeToolbar, BackofficeBreadcrumb } from "./BackofficeToolbar";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { adminRenderSession } from "@/features/identity/web/admin-render-session";
import { SESSION_COOKIE_NAME } from "@/features/identity/web/session-cookie";
import { TenantPresetProvider } from "@/features/tenancy/web/tenant-preset-context";
import { AdminNavShell } from "@/features/tenancy/web/shells/admin-nav-shell";
import { TenantReadinessService } from "@/features/tenancy/application/tenant-readiness.service";
import { canWriteCatalog } from "@/lib/authorization/permissions";

export default async function TenantAdminLayout({
  children,
  params,
}: Readonly<{
  children: React.ReactNode;
  params: Promise<{ tenantId: string }>;
}>) {
  const { tenantId } = await params;
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  if (!token) redirect("/login");
  let authority;
  try {
    authority = await adminRenderSession.authorizeTenant(token, tenantId);
  } catch {
    notFound();
  }

  const [stores, needsProduct] = await Promise.all([
    adminRenderSession.listTenants(token),
    canWriteCatalog(authority.membership.role)
      ? new TenantReadinessService().hasPublishedItem(authority.session, authority.membership).then(published => !published)
      : false,
  ]);
  const items = getAdminNavItems(
    tenantId,
    authority.membership.role,
    authority.membership.tenantPreset,
  );
  const switcher = (
    <details
      name="backoffice-toolbar"
      className="toolbar-menu relative min-w-0 text-sm"
    >
      <summary
        aria-label={`Cambiar negocio. Actual: ${authority.membership.tenantName}`}
        className="flex h-10 max-w-full cursor-pointer list-none items-center gap-2 rounded-full bg-white px-2.5 font-semibold text-neutral-900 hover:bg-neutral-200 sm:w-60 [&::-webkit-details-marker]:hidden"
      >
        <RiStore2Line size={17} className="shrink-0" aria-hidden />
        <span className="flex-1 truncate">
          {authority.membership.tenantName}
        </span>
        <RiArrowDownSLine
          size={18}
          className="shrink-0 rounded-full bg-neutral-200"
          aria-hidden
        />
      </summary>
      <div className="toolbar-popover toolbar-stores absolute z-50 mt-2 grid max-h-72 w-44 overflow-auto rounded-xl bg-white p-2 text-neutral-900 shadow-xl">
        {stores.map((store) => (
          <a
            key={store.tenantId}
            aria-current={store.tenantId === tenantId ? "true" : undefined}
            href={getBusinessEntryHref(store)}
            className="rounded-lg p-2 hover:bg-neutral-100"
          >
            {store.tenantName}
          </a>
        ))}
        <a href="/register" className="p-2">
          Registrar negocio
        </a>
      </div>
    </details>
  );
  return (
    <TenantPresetProvider
      preset={authority.membership.tenantPreset ?? "gastronomy"}
    >
      <div
        className={`${fitStyles.shell} flex min-h-dvh bg-[#0f1011] pb-[env(safe-area-inset-bottom)] text-white`}
      >
        <AdminNavShell
          menuUrl={buildStorefrontUrl(authority.membership.tenantSlug, { rootDomain: "kda.ar" })}
          tenantId={tenantId}
          role={authority.membership.role}
          email={authority.session.email}
        />
        <div className={`${fitStyles.content} min-w-0 flex-1`} data-business-tour-content>
          <header className="relative z-30 flex flex-wrap items-center justify-between gap-3 px-3 pb-4 pt-[max(1rem,env(safe-area-inset-top))] sm:px-6">
            <BackofficeBreadcrumb items={items} />
            <BackofficeToolbar
              key={tenantId}
              tenantId={tenantId}
              items={items}
              activationUrl={needsProduct
                ? `/admin/${tenantId}/catalog#cargar-productos`
                : undefined}
              ordersUrl={
                items.find((item) => item.href === `/admin/${tenantId}/orders`)
                  ?.href
              }
              storeSwitcher={switcher}
            />
          </header>
          <BusinessWelcome key={authority.membership.id} tenantId={tenantId} items={items} />
          {children}
        </div>
      </div>
    </TenantPresetProvider>
  );
}
