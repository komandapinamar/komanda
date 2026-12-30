import Link from "next/link";
import { notFound } from "next/navigation";
import { OrdersShell } from "@/features/tenancy/web/shells/orders-shell";
import { requireBackofficeTenant } from "@/features/identity/web/admin-render-session";
import { backofficePath } from "@/features/tenancy/web/backoffice-path";
import { canAccess } from "@/lib/authorization/permissions";
import { OrderQueryService } from "@/features/orders/application/order-query.service";
import { toDashboardOrder } from "@/features/orders/web/dashboard-order";
import { createVerifiedTenantContext } from "@/lib/tenant-context/types";

export default async function TenantOrdersPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams?: Promise<{ created?: string | string[] }>;
}) {
  const authority = await requireBackofficeTenant((await params).tenantSlug);
  const { tenantId, tenantSlug } = authority.membership;
  const resolvedSearchParams = searchParams ? await searchParams : {};
  const createdParam = Array.isArray(resolvedSearchParams.created)
    ? resolvedSearchParams.created[0]
    : resolvedSearchParams.created;
  const createdRef = createdParam?.trim() || null;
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
  const page = await new OrderQueryService().snapshot(context);

  return (
    <main className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
      <header className="flex flex-col justify-between gap-4 border-b border-separator-border pb-5 sm:flex-row sm:items-end" data-business-tour-area="Crear un pedido" data-business-tour-description="Registrá una venta desde el Backoffice con Crear pedido directo.">
        <Link
          href={`${backofficePath(tenantSlug)}/orders/new`}
          className="bg-button-primary button-press-motion inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-2lg px-3.5 text-body-medium text-text-white shadow-xs"
        >
          <span>Crear pedido directo</span>
        </Link>
      </header>

      {createdRef ? (
        <div
          role="status"
          className="flex items-center gap-2.5 rounded-2lg border border-emerald-500/30 bg-status-lime-background px-4 py-3 text-body-medium text-status-lime-text"
        >
          <span>✓</span>
          <p>
            Pedido creado correctamente
            {createdRef !== "1" ? ` (#${createdRef})` : ""}.
          </p>
        </div>
      ) : null}

      <OrdersShell
        tenantId={tenantId}
        initialOrders={page.data.map(toDashboardOrder)}
        initialCursor={page.eventCursor}
      />
    </main>
  );
}
