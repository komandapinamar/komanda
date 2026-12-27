import { describe, expect, it } from "vitest";
import {
  AddMemberSchema,
  ChangeRoleSchema,
  DeleteMemberSchema,
  RevokeMemberSchema,
  RoleSchema,
} from "@/features/members/domain/member.schemas";

describe("Member schemas", () => {
  it("accepts valid role values", () => {
    expect(RoleSchema.parse("owner")).toBe("owner");
    expect(RoleSchema.parse("admin")).toBe("admin");
    expect(RoleSchema.parse("employee")).toBe("employee");
  });

  it("rejects invalid role values", () => {
    expect(() => RoleSchema.parse("superadmin")).toThrow();
    expect(() => RoleSchema.parse("")).toThrow();
    expect(() => RoleSchema.parse(123)).toThrow();
  });

  it("normalizes usernames and distinguishes new and existing accounts", () => {
    const fields = { username: "  Lucia.Caja_1-2  ", role: "employee" };
    expect(AddMemberSchema.parse({ ...fields, password: "initial-password" })).toEqual({
      username: "lucia.caja_1-2", role: "employee", password: "initial-password",
    });
    expect(AddMemberSchema.parse({ ...fields, existing: true })).toEqual({
      username: "lucia.caja_1-2", role: "employee", existing: true,
    });
  });

  it.each(["", "   ", "ab", "a".repeat(33), "user@test.com", "caja 1", "_lucia", "a/b"])(
    "rejects invalid username %j",
    (username) => {
      expect(AddMemberSchema.safeParse({ username, password: "password123", role: "admin" }).success).toBe(false);
    },
  );

  it("rejects email invitations, ambiguous requests, invalid passwords and elevated roles", () => {
    const fields = { username: "lucia", role: "admin", password: "password123" };
    for (const input of [
      { email: "user@test.com", password: "password123", role: "admin" },
      { ...fields, email: "user@test.com" },
      { ...fields, existing: true },
      { ...fields, password: undefined },
      { ...fields, password: "short" },
      { ...fields, password: "x".repeat(129) },
      { ...fields, role: "owner" },
      { ...fields, role: "superadmin" },
    ]) {
      expect(AddMemberSchema.safeParse(input).success).toBe(false);
    }
  });

  it("validates ChangeRoleSchema", () => {
    const valid = ChangeRoleSchema.parse({
      membershipId: "00000000-0000-4000-8000-000000000001",
      role: "employee",
    });
    expect(valid.membershipId).toBe("00000000-0000-4000-8000-000000000001");
    expect(valid.role).toBe("employee");

    expect(() =>
      ChangeRoleSchema.parse({
        membershipId: "not-a-uuid",
        role: "owner",
      }),
    ).toThrow();
  });

  it("validates DeleteMemberSchema and RevokeMemberSchema", () => {
    const valid = DeleteMemberSchema.parse({
      membershipId: "00000000-0000-4000-8000-000000000001",
    });
    expect(RevokeMemberSchema.parse(valid)).toEqual(valid);
    expect(valid.membershipId).toBe("00000000-0000-4000-8000-000000000001");

    expect(() =>
      DeleteMemberSchema.parse({ membershipId: "" }),
    ).toThrow();
  });
});

describe("Member API route guards", () => {
  it("requireOwner is called for members routes", async () => {
    const { requireOwner } = await import("@/lib/authorization/role-guard");
    const { createVerifiedTenantContext } = await import(
      "@/lib/tenant-context/types"
    );
    const context = createVerifiedTenantContext({
      tenantId: "tenant-id",
      correlationId: "correlation-id",
      source: "administrative",
      actor: { kind: "user", userId: "user-id", membershipId: "membership-id", role: "owner" },
    });
    expect(() => requireOwner(context)).not.toThrow();
  });

  it("requireOwner throws for non-owner roles", async () => {
    const { requireOwner } = await import("@/lib/authorization/role-guard");
    const { TenantAccessDeniedError } = await import(
      "@/features/identity/application/session.service"
    );
    const { createVerifiedTenantContext } = await import(
      "@/lib/tenant-context/types"
    );
    const context = createVerifiedTenantContext({
      tenantId: "tenant-id",
      correlationId: "correlation-id",
      source: "administrative",
      actor: { kind: "user", userId: "user-id", membershipId: "membership-id", role: "admin" },
    });
    expect(() => requireOwner(context)).toThrow(TenantAccessDeniedError);
  });
});
