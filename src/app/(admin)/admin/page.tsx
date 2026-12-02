import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { adminRenderSession } from "@/features/identity/web/admin-render-session";
import { getBackofficeEntry } from "@/features/identity/web/backoffice-entry";
import { SESSION_COOKIE_NAME } from "@/features/identity/web/session-cookie";

export default async function BackofficeEntryPage() {
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  if (!token) redirect("/login");
  const memberships = await adminRenderSession
    .listTenants(token)
    .catch(() => null);
  redirect(memberships ? getBackofficeEntry(memberships) : "/login");
}
