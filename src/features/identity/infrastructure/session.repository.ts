import "server-only";

import { randomUUID } from "node:crypto";
import { and, eq, isNull, lte, sql } from "drizzle-orm";
import { tenantLocations, tenantMemberships, tenants, userSessions, users } from "@/db/schema";
import {
  withIdentityTransaction,
  withPlatformServiceTransaction,
} from "@/db/tenant-transaction";
import type {
  LiveMembership,
  SessionIdentity,
  SessionRepository,
  TenantLocationSummary,
} from "@/features/identity/application/session.service";
import { SESSION_ACTIVITY_INTERVAL_MS } from "@/features/identity/application/session.service";

export class DatabaseSessionRepository implements SessionRepository {
  async findCredential(identifier: string) {
    return withPlatformServiceTransaction(
      { serviceId: "identity-login", correlationId: randomUUID() },
      async (transaction) => {
        const [user] = await transaction
          .select({ userId: users.id, passwordHash: users.passwordHash, status: users.status })
          .from(users)
          .where(eq(identifier.includes("@") ? users.normalizedEmail : users.username, identifier))
          .limit(1);
        return user ?? null;
      },
    );
  }

  async insertSession(input: {
    userId: string;
    tokenDigest: string;
    expiresAt: Date;
    metadata: Record<string, unknown>;
  }) {
    return withIdentityTransaction(
      { userId: input.userId, correlationId: randomUUID() },
      async (transaction) => {
        const [session] = await transaction
          .insert(userSessions)
          .values(input)
          .returning({ id: userSessions.id });
        if (!session) throw new Error("Failed to create session.");
        return session;
      },
    );
  }

  async findSessionByDigest(tokenDigest: string): Promise<SessionIdentity | null> {
    return withIdentityTransaction(
      { sessionTokenDigest: tokenDigest, correlationId: randomUUID() },
      async (transaction) => {
        const [session] = await transaction
          .select()
          .from(userSessions)
          .where(eq(userSessions.tokenDigest, tokenDigest))
          .limit(1);
        if (!session) return null;
        await transaction.execute(
          sql`select set_config('app.user_id', ${session.userId}, true)`,
        );
        const [user] = await transaction
          .select()
          .from(users)
          .where(eq(users.id, session.userId))
          .limit(1);
        if (!user) return null;
        return {
          sessionId: session.id,
          client: typeof session.metadata.client === "string" ? session.metadata.client : undefined,
          userId: user.id,
          email: user.email,
          username: user.username,
          userStatus: user.status,
          expiresAt: session.expiresAt,
          revokedAt: session.revokedAt,
          lastSeenAt: session.lastSeenAt,
        };
      },
    );
  }

  async touchSession(sessionId: string, userId: string, seenAt: Date) {
    await withIdentityTransaction(
      { userId, correlationId: randomUUID() },
      async (transaction) => {
        await transaction
          .update(userSessions)
          .set({ lastSeenAt: seenAt })
          .where(
            and(
              eq(userSessions.id, sessionId),
              eq(userSessions.userId, userId),
              isNull(userSessions.revokedAt),
              lte(userSessions.lastSeenAt, new Date(seenAt.getTime() - SESSION_ACTIVITY_INTERVAL_MS)),
            ),
          );
      },
    );
  }

  async revokeSession(sessionId: string, userId: string, revokedAt: Date) {
    await withIdentityTransaction(
      { userId, correlationId: randomUUID() },
      async (transaction) => {
        await transaction
          .update(userSessions)
          .set({ revokedAt })
          .where(
            and(eq(userSessions.id, sessionId), eq(userSessions.userId, userId)),
          );
      },
    );
  }

  async findLiveMembership(userId: string, tenantId: string) {
    return withIdentityTransaction(
      { userId, tenantId, correlationId: randomUUID() },
      async (transaction): Promise<LiveMembership | null> => {
        const [row] = await transaction
          .select({
            id: tenantMemberships.id,
            tenantId: tenantMemberships.tenantId,
            role: tenantMemberships.role,
            status: tenantMemberships.status,
            tenantStatus: tenants.status,
            tenantName: tenants.name,
            tenantSlug: tenants.slug,
            tenantPreset: tenants.preset,
          })
          .from(tenantMemberships)
          .innerJoin(tenants, eq(tenants.id, tenantMemberships.tenantId))
          .where(
            and(
              eq(tenantMemberships.userId, userId),
              eq(tenantMemberships.tenantId, tenantId),
            ),
          )
          .limit(1);
        return row ?? null;
      },
    );
  }

  async listLiveMemberships(userId: string) {
    return withIdentityTransaction(
      { userId, correlationId: randomUUID() },
      async (transaction): Promise<LiveMembership[]> => {
        const rows = await transaction
          .select({ membership: tenantMemberships, tenant: tenants })
          .from(tenantMemberships)
          .innerJoin(tenants, eq(tenants.id, tenantMemberships.tenantId))
          .where(eq(tenantMemberships.userId, userId));
        return rows.map(({ membership, tenant }) => ({
          id: membership.id,
          tenantId: tenant.id,
          role: membership.role,
          status: membership.status,
          tenantStatus: tenant.status,
          tenantName: tenant.name,
          tenantSlug: tenant.slug,
          tenantPreset: tenant.preset,
        }));
      },
    );
  }

  async findActivePrimaryLocation(tenantId: string): Promise<TenantLocationSummary | null> {
    return withIdentityTransaction(
      { tenantId, correlationId: randomUUID() },
      async (transaction) => {
        const [location] = await transaction
          .select({
            id: tenantLocations.id,
            name: tenantLocations.name,
            timezone: tenantLocations.timezone,
            status: tenantLocations.status,
          })
          .from(tenantLocations)
          .where(
            and(
              eq(tenantLocations.tenantId, tenantId),
              eq(tenantLocations.isPrimary, true),
              eq(tenantLocations.status, "active"),
            ),
          )
          .limit(1);
        return location
          ? {
              id: location.id,
              name: location.name,
              timezone: location.timezone,
              status: location.status,
            }
          : null;
      },
    );
  }
}
