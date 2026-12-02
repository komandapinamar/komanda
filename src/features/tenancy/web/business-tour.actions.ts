"use server";

import { cookies } from "next/headers";
import { and, eq } from "drizzle-orm";
import { users } from "@/db/schema";
import { withIdentityTransaction } from "@/db/tenant-transaction";
import { adminRenderSession } from "@/features/identity/web/admin-render-session";
import { SESSION_COOKIE_NAME } from "@/features/identity/web/session-cookie";

async function authorizeTour(tenantId: string) {
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;
  const { session } = await adminRenderSession.authorizeTenant(token, tenantId);
  return { userId: session.userId, tenantId, correlationId: crypto.randomUUID() };
}

export async function shouldShowBusinessTour(tenantId: string) {
  const context = await authorizeTour(tenantId);
  if (!context) return false;
  return withIdentityTransaction(context, async (tx) => {
    const [user] = await tx.select({ seen: users.businessTourSeen })
      .from(users)
      .where(eq(users.id, context.userId))
      .limit(1);
    return user?.seen === false;
  });
}

export async function markBusinessTourSeen(tenantId: string) {
  const context = await authorizeTour(tenantId);
  if (!context) return;
  return withIdentityTransaction(
    context,
    async (tx) => {
      await tx.update(users).set({ businessTourSeen: true })
        .where(and(eq(users.id, context.userId), eq(users.businessTourSeen, false)));
    },
  );
}
