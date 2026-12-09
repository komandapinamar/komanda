import styles from "@/features/catalog/web/CatalogLayout.module.css";
import { notFound } from "next/navigation";
import { CatalogService } from "@/features/catalog/application/catalog.service";
import { CatalogShell } from "@/features/tenancy/web/shells/catalog-shell";
import { requireBackofficeTenant } from "@/features/identity/web/admin-render-session";
import { canAccess, canWriteCatalog } from "@/lib/authorization/permissions";
import { createVerifiedTenantContext } from "@/lib/tenant-context/types";

export default async function CatalogPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  const authority = await requireBackofficeTenant((await params).tenantSlug);
  const { tenantId } = authority.membership;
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
