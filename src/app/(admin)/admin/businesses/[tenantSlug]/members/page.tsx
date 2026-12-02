import { notFound } from "next/navigation";
import { requireBackofficeTenant } from "@/features/identity/web/admin-render-session";
import { canAccess } from "@/lib/authorization/permissions";
import { MemberService } from "@/features/members/application/member.service";
import { MemberManager } from "@/features/members/web/MemberManager";
import { createVerifiedTenantContext } from "@/lib/tenant-context/types";

export default async function MembersPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  const authority = await requireBackofficeTenant((await params).tenantSlug);
  const { tenantId } = authority.membership;
  if (!canAccess(authority.membership.role, "members")) {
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
  const members = await new MemberService().listMembers(context);

  return (
    <main className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
      <h1 className="sr-only">Miembros</h1>
      <MemberManager tenantId={tenantId} initialMembers={members} />
    </main>
  );
}
