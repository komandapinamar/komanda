import {
  setTenantTransactionContext,
  withPlatformServiceTransaction,
  withTenantTransaction,
} from "@/db/tenant-transaction";
import { appendAuditEvent } from "@/lib/audit/audit.service";
import bcrypt from "bcrypt";
import type { TenantContext } from "@/lib/tenant-context/types";
import {
  AddMemberSchema,
  ChangeRoleSchema,
  DeleteMemberSchema,
  type AddMemberInput,
  type ChangeRoleInput,
  type DeleteMemberInput,
  type MemberOutput,
  type RevokeMemberInput,
} from "@/features/members/domain/member.schemas";
import { MemberRepository } from "@/features/members/infrastructure/member.repository";

export class UserAlreadyMemberError extends Error {
  readonly code = "USER_ALREADY_MEMBER";
}

export class LastOwnerError extends Error {
  readonly code = "LAST_OWNER";
}

export const MEMBERSHIP_AUDIT_EVENTS = {
  CREATED: "membership_created",
  ROLE_CHANGED: "membership_role_changed",
  REVOKED: "membership_revoked",
} as const;

export class UsernameTakenError extends Error {
  readonly code = "USERNAME_TAKEN";
}

export class MemberUserNotFoundError extends Error {
  readonly code = "USER_NOT_FOUND";
}

export class MemberService {
  async listMembers(context: TenantContext): Promise<MemberOutput[]> {
    return withPlatformServiceTransaction(
      { serviceId: "member-service-list", correlationId: context.correlationId },
      async (tx) => {
        await setTenantTransactionContext(tx, context.tenantId);
        return new MemberRepository(tx, context.tenantId).list();
      },
    );
  }

  async addMember(
    context: TenantContext,
    input: AddMemberInput,
  ): Promise<MemberOutput> {
    const data = AddMemberSchema.parse(input);

    return withPlatformServiceTransaction(
      { serviceId: "member-service", correlationId: context.correlationId },
      async (tx) => {
        await setTenantTransactionContext(tx, context.tenantId);
        const repository = new MemberRepository(tx, context.tenantId);
        const identity = await repository.findIdentity(data.username);
        if (identity?.membershipStatus === "active") {
          throw new UserAlreadyMemberError();
        }

        // A common username may already belong to somebody at another store.
        // Only an explicit request to link that account can grant it access.
        let userId: string;
        if ("existing" in data) {
          if (identity?.status !== "active") throw new MemberUserNotFoundError();
          userId = identity.id;
        } else {
          if (identity) throw new UsernameTakenError();
          const created = await repository.createIdentity(
            data.username,
            await bcrypt.hash(data.password, 12),
          );
          if (!created) throw new UsernameTakenError();
          userId = created.id;
        }

        const member = await repository.create(userId, data.role);
        if (!member) throw new UserAlreadyMemberError();

        await appendAuditEvent(tx, context, {
          action: MEMBERSHIP_AUDIT_EVENTS.CREATED,
          resourceType: "tenant_membership",
          resourceId: member.id,
          outcome: "allowed",
          metadata: { userId, role: data.role, existingIdentity: "existing" in data },
        });

        return { ...member, username: data.username, email: null };
      },
    );
  }

  async changeRole(
    context: TenantContext,
    input: ChangeRoleInput,
  ): Promise<void> {
    const data = ChangeRoleSchema.parse(input);
    return withTenantTransaction(context, async (transaction) => {
      const repository = new MemberRepository(transaction, context.tenantId);
      const membership = await repository.findMembership(data.membershipId);
      if (!membership) {
        throw new Error("Membership not found");
      }
      const actorUserId =
        context.actor.kind === "user" ? context.actor.userId : null;
      if (actorUserId && membership.userId === actorUserId && membership.role === "owner") {
        const ownerCount = await repository.countActiveOwners();
        if (ownerCount <= 1) {
          throw new LastOwnerError(
            "Cannot change role of the last active owner",
          );
        }
      }
      await repository.updateRole(data.membershipId, data.role);
      await appendAuditEvent(transaction, context, {
        action: MEMBERSHIP_AUDIT_EVENTS.ROLE_CHANGED,
        resourceType: "tenant_membership",
        resourceId: data.membershipId,
        outcome: "allowed",
        metadata: {
          membershipId: data.membershipId,
          previousRole: membership.role,
          newRole: data.role,
        },
      });
    });
  }

  async deleteMember(
    context: TenantContext,
    input: DeleteMemberInput,
  ): Promise<void> {
    const data = DeleteMemberSchema.parse(input);
    return withPlatformServiceTransaction(
      { serviceId: "member-service", correlationId: context.correlationId },
      async (transaction) => {
        await setTenantTransactionContext(transaction, context.tenantId);
        const repository = new MemberRepository(transaction, context.tenantId);
        const membership = await repository.findMembership(data.membershipId);
        if (!membership) {
          throw new Error("Membership not found");
        }
        const actorUserId =
          context.actor.kind === "user" ? context.actor.userId : null;
        if (actorUserId && membership.userId === actorUserId && membership.role === "owner") {
          const ownerCount = await repository.countActiveOwners();
          if (ownerCount <= 1) {
            throw new LastOwnerError(
              "Cannot remove the last active owner",
            );
          }
        }
        await repository.delete(data.membershipId);
        await repository.deleteUserIfUnassigned(membership.userId);
        await appendAuditEvent(transaction, context, {
          action: MEMBERSHIP_AUDIT_EVENTS.REVOKED,
          resourceType: "tenant_membership",
          resourceId: data.membershipId,
          outcome: "allowed",
          metadata: {
            membershipId: data.membershipId,
            previousRole: membership.role,
          },
        });
      },
    );
  }

  async revokeMember(
    context: TenantContext,
    input: RevokeMemberInput,
  ): Promise<void> {
    return this.deleteMember(context, input);
  }
}
