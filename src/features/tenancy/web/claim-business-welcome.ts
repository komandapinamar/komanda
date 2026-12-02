"use server";

import { cookies } from "next/headers";
import { and, eq } from "drizzle-orm";
import { users } from "@/db/schema";
import { withIdentityTransaction } from "@/db/tenant-transaction";
import { adminRenderSession } from "@/features/identity/web/admin-render-session";
import { SESSION_COOKIE_NAME } from "@/features/identity/web/session-cookie";

export async function claimBusinessWelcome(tenantId: string) {
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  if (!token) return false;
  const { session } = await adminRenderSession.authorizeTenant(token, tenantId);
  return withIdentityTransaction(
    { userId: session.userId, tenantId, correlationId: crypto.randomUUID() },
    async (tx) => {
      const rows = await tx.update(users).set({ businessWelcomeSeen: true })
        .where(and(eq(users.id, session.userId), eq(users.businessWelcomeSeen, false)))
        .returning({ id: users.id });
      return rows.length > 0;
    },
  );
}
