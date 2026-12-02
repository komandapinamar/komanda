import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { adminRenderSession } from "@/features/identity/web/admin-render-session";
import { SESSION_COOKIE_NAME } from "@/features/identity/web/session-cookie";
import { canAccess } from "@/lib/authorization/permissions";
import { MemberService } from "@/features/members/application/member.service";
import { MemberManager } from "@/features/members/web/MemberManager";
import { createVerifiedTenantContext } from "@/lib/tenant-context/types";

export default async function MembersPage({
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
