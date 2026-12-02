import styles from "@/features/catalog/web/CatalogLayout.module.css";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { CatalogService } from "@/features/catalog/application/catalog.service";
import { CatalogShell } from "@/features/tenancy/web/shells/catalog-shell";
import { adminRenderSession } from "@/features/identity/web/admin-render-session";
import { SESSION_COOKIE_NAME } from "@/features/identity/web/session-cookie";
import { canAccess, canWriteCatalog } from "@/lib/authorization/permissions";
import { createVerifiedTenantContext } from "@/lib/tenant-context/types";

export default async function CatalogPage({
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
  if (!canAccess(authority.membership.role, "catalog")) {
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
  const service = new CatalogService();
  const { categories, items, addonGroups, combos } = await service.loadEditor(
    context,
    authority.membership.tenantPreset ?? "gastronomy",
  );

  const isReadOnly = !canWriteCatalog(authority.membership.role);


  return (
    <main className={`${styles.page} w-full min-w-0 px-3 sm:px-6`}>
      <h1 className="sr-only">Catálogo</h1>
      <CatalogShell
        tenantId={tenantId}
        initialCategories={categories}
        initialItems={items}
        initialAddonGroups={addonGroups}
        initialCombos={combos}
        isReadOnly={isReadOnly}
      />
    </main>
  );
}
