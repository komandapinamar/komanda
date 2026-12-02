import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import AdminLoginForm from "@/features/identity/web/AdminLoginForm";
import { getBackofficeEntry } from "@/features/identity/web/backoffice-entry";
import { adminRenderSession } from "@/features/identity/web/admin-render-session";
import { SESSION_COOKIE_NAME } from "@/features/identity/web/session-cookie";

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<{ google?: string | string[] }>;
}) {
  const { google } = await searchParams;
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  if (token && google !== "link" && google !== "failed" && google !== "unavailable") {
    const memberships = await adminRenderSession.listTenants(token).catch(() => null);
    if (memberships) redirect(getBackofficeEntry(memberships));
  }

  return <AdminLoginForm google={typeof google === "string" ? google : undefined} />;
}
