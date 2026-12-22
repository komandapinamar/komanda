import "server-only";

import { and, count, eq, notExists } from "drizzle-orm";
import { tenantMemberships, users } from "@/db/schema";
import type { TenantTransaction } from "@/db/tenant-transaction";
import type { MemberOutput } from "@/features/members/domain/member.schemas";

const membershipFields = {
  id: tenantMemberships.id,
  role: tenantMemberships.role,
  status: tenantMemberships.status,
  createdAt: tenantMemberships.createdAt,
};

export class MemberRepository {
  constructor(
    private readonly transaction: TenantTransaction,
    private readonly tenantId: string,
  ) {}

  async list(): Promise<MemberOutput[]> {
    return this.transaction
      .select({ ...membershipFields, username: users.username, email: users.email })
      .from(tenantMemberships)
      .innerJoin(users, eq(tenantMemberships.userId, users.id))
      .where(and(
        eq(tenantMemberships.tenantId, this.tenantId),
        eq(tenantMemberships.status, "active"),
      ))
      .orderBy(tenantMemberships.createdAt);
  }

  async findIdentity(username: string) {
    const [identity] = await this.transaction
      .select({
        id: users.id,
        status: users.status,
        membershipStatus: tenantMemberships.status,
      })
      .from(users)
      .leftJoin(tenantMemberships, and(
        eq(tenantMemberships.tenantId, this.tenantId),
        eq(tenantMemberships.userId, users.id),
      ))
      .where(eq(users.username, username))
      .limit(1);
    return identity;
  }

  async createIdentity(username: string, passwordHash: string) {
    const [user] = await this.transaction
      .insert(users)
      .values({ username, passwordHash, status: "active" })
      .onConflictDoNothing({ target: users.username })
      .returning({ id: users.id });
    return user;
  }

  async create(userId: string, role: "admin" | "employee") {
    // A concurrent invitation must never change an active member's role.
    const [membership] = await this.transaction
      .insert(tenantMemberships)
      .values({ tenantId: this.tenantId, userId, role, status: "active" })
      .onConflictDoUpdate({
        target: [tenantMemberships.tenantId, tenantMemberships.userId],
        set: { role, status: "active", updatedAt: new Date() },
        setWhere: eq(tenantMemberships.status, "revoked"),
      })
      .returning(membershipFields);
    return membership;
  }

  async updateRole(
    membershipId: string,
    role: "owner" | "admin" | "employee",
  ): Promise<void> {
    await this.transaction
      .update(tenantMemberships)
      .set({ role })
      .where(
        and(
          eq(tenantMemberships.tenantId, this.tenantId),
          eq(tenantMemberships.id, membershipId),
        ),
      );
  }

  async delete(membershipId: string): Promise<void> {
    await this.transaction
      .delete(tenantMemberships)
      .where(
        and(
          eq(tenantMemberships.tenantId, this.tenantId),
          eq(tenantMemberships.id, membershipId),
        ),
      );
  }

  async deleteUserIfUnassigned(userId: string): Promise<void> {
    await this.transaction
      .delete(users)
      .where(
        and(
          eq(users.id, userId),
          notExists(
            this.transaction
              .select({ userId: tenantMemberships.userId })
              .from(tenantMemberships)
              .where(eq(tenantMemberships.userId, userId)),
          ),
        ),
      );
  }

  async revoke(membershipId: string): Promise<void> {
    return this.delete(membershipId);
  }

  async countActiveOwners(): Promise<number> {
    const [result] = await this.transaction
      .select({ count: count() })
      .from(tenantMemberships)
      .where(
        and(
          eq(tenantMemberships.tenantId, this.tenantId),
          eq(tenantMemberships.role, "owner"),
          eq(tenantMemberships.status, "active"),
        ),
      );
    return result.count;
  }

  async findMembership(
    membershipId: string,
  ): Promise<{ userId: string; role: string } | null> {
    const [membership] = await this.transaction
      .select({
        userId: tenantMemberships.userId,
        role: tenantMemberships.role,
      })
      .from(tenantMemberships)
      .where(
        and(
          eq(tenantMemberships.tenantId, this.tenantId),
          eq(tenantMemberships.id, membershipId),
        ),
      )
      .limit(1);
    return membership ?? null;
  }
}
