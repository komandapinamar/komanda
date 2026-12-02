import "server-only";

import { cache } from "react";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { SessionService } from "@/features/identity/application/session.service";
import { DatabaseSessionRepository } from "@/features/identity/infrastructure/session.repository";
import { SESSION_COOKIE_NAME } from "./session-cookie";

// React clears these entries between server requests. API handlers still
// authorize independently, and a navigation never reuses an old membership.
class AdminRenderSession extends SessionService {
  override resolve = cache((token: string) => super.resolve(token));

  override authorizeTenant = cache((token: string, tenantId: string) =>
    super.authorizeTenant(token, tenantId),
  );

  override listTenants = cache((token: string) => super.listTenants(token));
}

export const adminRenderSession = new AdminRenderSession(
  new DatabaseSessionRepository(),
  async () => false,
);

export const requireBackofficeTenant = cache(async (tenantSlug: string) => {
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  if (!token) redirect("/login");

  const authority = await Promise.all([
    adminRenderSession.resolve(token),
    adminRenderSession.listTenants(token),
  ]).catch(() => null);
  if (!authority) notFound();

  const [session, stores] = authority;
  const membership = stores.find((store) => store.tenantSlug === tenantSlug);
  if (!membership) notFound();
  return { session, membership, stores };
});
