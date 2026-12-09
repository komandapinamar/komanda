import { notFound } from "next/navigation";
import { CatalogService } from "@/features/catalog/application/catalog.service";
import { requireBackofficeTenant } from "@/features/identity/web/admin-render-session";
import { canAccess } from "@/lib/authorization/permissions";
import { AdminDirectOrderForm } from "@/features/orders/web/AdminDirectOrderForm";
import { createVerifiedTenantContext } from "@/lib/tenant-context/types";

export default async function NewDirectOrderPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  const authority = await requireBackofficeTenant((await params).tenantSlug);
  const { tenantId, tenantSlug } = authority.membership;

  if (!canAccess(authority.membership.role, "pedidos")) {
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
  const [items, categories] = await Promise.all([
    service.listItems(context),
    service.listCategories(context),
  ]);

  return (
    <main className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
      <h1 className="sr-only">Nuevo pedido directo</h1>

      <AdminDirectOrderForm
        tenantId={tenantId}
        tenantSlug={tenantSlug}
        initialItems={items}
        initialCategories={categories}
      />
    </main>
  );
}
