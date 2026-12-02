import "server-only";
import { randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { users } from "@/db/schema";
import { withPlatformServiceTransaction } from "@/db/tenant-transaction";

const context = () => ({ serviceId: "identity-google", correlationId: randomUUID() });

export function resolveGoogleAccount(subject: string, email: string) {
  return withPlatformServiceTransaction(context(), async (tx) => {
    // Both email and provider subject are unique. A concurrent insert waits for
    // its winner, then the following reads resolve the committed account.
    await tx.insert(users).values({
      email, normalizedEmail: email, googleSubject: subject,
      emailVerifiedAt: new Date(), status: "active",
    }).onConflictDoNothing();
    const [linked] = await tx.select({ id: users.id, status: users.status }).from(users)
      .where(eq(users.googleSubject, subject));
    if (linked?.status === "active") return { id: linked.id, needsLink: false };
    if (!linked) {
      const [owner] = await tx.select({ id: users.id }).from(users).where(and(
        eq(users.normalizedEmail, email), eq(users.status, "active"), isNull(users.googleSubject),
      ));
      if (owner) return { id: owner.id, needsLink: true };
    }
    throw new Error("Google identity unavailable");
  });
}

export function linkGoogleAccount(userId: string, subject: string) {
  return withPlatformServiceTransaction(context(), async (tx) => {
    const rows = await tx.update(users).set({ googleSubject: subject, updatedAt: new Date() })
      .where(and(eq(users.id, userId), eq(users.status, "active"), isNull(users.googleSubject)))
      .returning({ id: users.id });
    return rows.length === 1;
  });
}
