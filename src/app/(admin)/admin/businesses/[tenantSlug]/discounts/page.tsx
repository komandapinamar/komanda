import { notFound } from "next/navigation";
import { requireBackofficeTenant } from "@/features/identity/web/admin-render-session";
import { canAccess } from "@/lib/authorization/permissions";
import { DiscountService } from "@/features/discounts/application/discount.service";
import { AdminDiscountsPanel } from "@/features/discounts/web/AdminDiscountsPanel";
import { createVerifiedTenantContext } from "@/lib/tenant-context/types";

export default async function DiscountsPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  const authority = await requireBackofficeTenant((await params).tenantSlug);
  const { tenantId } = authority.membership;

  if (!canAccess(authority.membership.role, "promociones")) {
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

  const { items } = await new DiscountService().listDiscounts(context);

  return (
    <main className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
      <AdminDiscountsPanel tenantId={tenantId} initialDiscounts={items} expressRetail={authority.membership.tenantPreset === "express_retail"} />
    </main>
  );
}
