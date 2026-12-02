import Link from "next/link";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { adminRenderSession } from "@/features/identity/web/admin-render-session";
import { SESSION_COOKIE_NAME } from "@/features/identity/web/session-cookie";
import { TenantPresetProvider } from "@/features/tenancy/web/tenant-preset-context";
import { AdminNavShell } from "@/features/tenancy/web/shells/admin-nav-shell";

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

  const stores = await adminRenderSession.listTenants(token);
  const switcher = (
    <details className="relative text-sm">
      <summary className="cursor-pointer rounded-full bg-white px-4 py-2 font-semibold text-neutral-900">
        {authority.membership.tenantName}
      </summary>
      <div className="absolute right-0 z-50 mt-2 grid max-h-72 w-44 overflow-auto rounded-xl bg-white p-2 text-neutral-900 shadow-xl">
        {stores.map((store) => (
          <a
            key={store.tenantId}
            href={`/admin/${store.tenantId}`}
            className="rounded-lg p-2 hover:bg-neutral-100"
          >
            {store.tenantName}
          </a>
        ))}
        <Link href="/admin/select-business?elegir=1" className="p-2">Ver mis tiendas</Link>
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
      <div className="flex min-h-dvh bg-[#212222] text-white">
        <AdminNavShell
          tenantId={tenantId}
          role={authority.membership.role}
          switchBusiness={switcher}
        />
        <div className="min-w-0 flex-1">
          <header className="flex items-center justify-between gap-3 px-4 py-4 sm:px-8">
            <span className="komanda-logo text-xl">
              Komanda Business
            </span>
            {switcher}
          </header>
          {children}
        </div>
      </div>
    </TenantPresetProvider>
  );
}
