import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import AdminLoginForm from "@/features/identity/web/AdminLoginForm";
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
    if (memberships) redirect(memberships.length ? "/admin/select-business" : "/register");
  }

  return (
    <main className="grid min-h-dvh place-items-center bg-background-full bg-[url('/images/ko-pop-print.webp')] bg-size-[clamp(30rem,75vw,66rem)_auto] bg-center p-4 sm:p-8">
      <AdminLoginForm google={typeof google === "string" ? google : undefined} />
    </main>
  );
}
