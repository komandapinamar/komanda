import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { adminRenderSession } from "@/features/identity/web/admin-render-session";
import { SESSION_COOKIE_NAME } from "@/features/identity/web/session-cookie";
import { backofficePath } from "@/features/tenancy/web/backoffice-path";

const tenantIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export default async function LegacyBackofficePage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantId: string; section?: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tenantId, section = [] } = await params;
  if (!tenantIdPattern.test(tenantId) || section.some((segment) => !/^[a-z-]+$/.test(segment))) {
    notFound();
  }

  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  if (!token) redirect("/login");
  const authority = await adminRenderSession
    .authorizeTenant(token, tenantId.toLowerCase())
    .catch(() => null);
  if (!authority) notFound();

  const query = new URLSearchParams();
  for (const [key, values] of Object.entries(await searchParams)) {
    for (const value of Array.isArray(values) ? values : [values]) {
      if (value !== undefined) query.append(key, value);
    }
  }
  const path = [backofficePath(authority.membership.tenantSlug), ...section].join("/");
  redirect(query.size ? `${path}?${query}` : path);
}
