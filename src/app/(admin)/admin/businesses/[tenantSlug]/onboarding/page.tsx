import { redirect } from "next/navigation";
import { requireBackofficeTenant } from "@/features/identity/web/admin-render-session";
import { backofficePath } from "@/features/tenancy/web/backoffice-path";

export default async function TenantOnboardingRedirectPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  const { membership } = await requireBackofficeTenant((await params).tenantSlug);
  redirect(`${backofficePath(membership.tenantSlug)}/settings`);
}
