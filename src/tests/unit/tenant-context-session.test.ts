import { describe, expect, it, vi } from "vitest";
import { webLoginSchema, operatorLoginSchema } from "@/features/identity/domain/credentials";
import {
  SessionService,
  TenantAccessDeniedError,
  digestSessionToken,
  type SessionRepository,
} from "@/features/identity/application/session.service";
import {
  resolveAdministrativeTenantContext,
  resolvePublicTenantContext,
  TenantResolutionError,
  type TenantResolverStore,
} from "@/lib/tenant-context/resolvers";

function resolverStore(): TenantResolverStore {
  return {
    resolvePublicSlug: vi.fn(async (slug) =>
      slug === "tenant-a"
        ? { tenantId: "tenant-a-id", status: "active" as const }
        : null,
    ),
    resolveAdministrativeAuthority: vi.fn(async ({ tenantId }) =>
      tenantId === "tenant-a-id"
        ? {
            tenantId,
            status: "active" as const,
            userId: "user-a",
            membershipId: "membership-a",
            role: "owner" as const,
          }
        : null,
    ),
    resolveWebhookRoute: vi.fn(),
    resolvePrintAgent: vi.fn(),
    resolvePersistedWork: vi.fn(),
    authorizeMaintenance: vi.fn(),
  };
}

describe("trusted tenant context resolvers", () => {
  it("does not accept a tenant id without live administrative authority", async () => {
    const store = resolverStore();
    await expect(
      resolveAdministrativeTenantContext(store, {
        sessionToken: "opaque-session",
        tenantId: "tenant-b-id",
        correlationId: "correlation-id",
      }),
    ).rejects.toBeInstanceOf(TenantResolutionError);
  });

  it("resolves only active public tenants", async () => {
    const context = await resolvePublicTenantContext(resolverStore(), {
      normalizedSlug: "tenant-a",
      correlationId: "correlation-id",
    });
    expect(context.tenantId).toBe("tenant-a-id");
    expect(context.actor).toEqual({
      kind: "anonymous",
      tenantSlug: "tenant-a",
    });
  });
});

describe("login identifiers", () => {
  it("keeps usernames separate from email and Google sign-in", () => {
    const account = { username: "  CAJA.2  ", password: "password123" };
    const email = "caja.2@example.test";
    expect(webLoginSchema.parse(account)).toEqual({ ...account, username: "caja.2" });
    expect(webLoginSchema.safeParse({ ...account, email }).success).toBe(false);
    expect(webLoginSchema.safeParse({ ...account, linkGoogle: true }).success).toBe(false);
    expect(webLoginSchema.safeParse({ email, password: account.password, linkGoogle: true }).success).toBe(true);
    expect(webLoginSchema.safeParse({ email: account.username, password: account.password }).success).toBe(false);
    expect(operatorLoginSchema(8).safeParse({ email: account.username, password: account.password }).success).toBe(true);
  });
});

describe("revocable session service", () => {
  it("writes session activity only when at least five minutes old and still rechecks membership", async () => {
    const now = new Date("2026-07-05T12:00:00.000Z");
    const session = {
      sessionId: "session-a",
      userId: "user-a",
      email: "owner.a@example.test",
      userStatus: "active" as const,
      expiresAt: new Date("2026-07-05T20:00:00.000Z"),
      revokedAt: null,
      lastSeenAt: new Date("2026-07-05T11:55:00.001Z"),
    };
    const repository: SessionRepository = {
      findCredential: vi.fn(),
      insertSession: vi.fn(),
      findSessionByDigest: vi.fn(async () => session),
      touchSession: vi.fn(),
      revokeSession: vi.fn(),
      findLiveMembership: vi.fn().mockResolvedValueOnce({
        id: "membership-a",
        tenantId: "tenant-a",
        role: "owner",
        status: "active",
        tenantStatus: "active",
        tenantName: "Tenant A",
        tenantSlug: "tenant-a",
      }).mockResolvedValueOnce(null),
      listLiveMemberships: vi.fn(),
    };
    const service = new SessionService(repository, async () => true, () => now);

    await service.authorizeTenant("token", "tenant-a");
    expect(repository.touchSession).not.toHaveBeenCalled();
    session.lastSeenAt = new Date("2026-07-05T11:55:00.000Z");
    await expect(service.authorizeTenant("token", "tenant-a")).rejects.toBeInstanceOf(TenantAccessDeniedError);
    expect(repository.touchSession).toHaveBeenCalledExactlyOnceWith("session-a", "user-a", now);
    expect(repository.findLiveMembership).toHaveBeenCalledTimes(2);
  });

  it("persists only a digest and rechecks the live membership", async () => {
    let insertedDigest = "";
    const repository: SessionRepository = {
      findCredential: vi.fn(async () => ({
        userId: "user-a",
        passwordHash: "hash",
        status: "active" as const,
      })),
      insertSession: vi.fn(async (input) => {
        insertedDigest = input.tokenDigest;
        return { id: "session-a" };
      }),
      findSessionByDigest: vi.fn(async (digest) => ({
        sessionId: "session-a",
        userId: "user-a",
        email: "owner.a@example.test",
        userStatus: "active" as const,
        expiresAt: new Date("2026-07-05T20:00:00.000Z"),
        revokedAt: null,
        tokenDigest: digest,
      })),
      touchSession: vi.fn(),
      revokeSession: vi.fn(),
      findLiveMembership: vi.fn(async () => ({
        id: "membership-a",
        tenantId: "tenant-a",
        role: "owner" as const,
        status: "active" as const,
        tenantStatus: "active" as const,
        tenantName: "Tenant A",
        tenantSlug: "tenant-a",
      })),
      listLiveMemberships: vi.fn(async () => []),
    };
    const service = new SessionService(
      repository,
      async () => true,
      () => new Date("2026-07-05T12:00:00.000Z"),
    );
    const created = await service.create({
      email: "OWNER.A@example.test",
      password: "correct-password",
    });

    expect(repository.findCredential).toHaveBeenCalledWith("owner.a@example.test");
    expect(insertedDigest).toBe(digestSessionToken(created.token));
    expect(insertedDigest).not.toContain(created.token);
    expect(created.expiresAt.toISOString()).toBe("2026-07-05T20:00:00.000Z");
    const android = await service.create({
      email: "owner.a@example.test",
      password: "correct-password",
      metadata: { client: "android" },
    });
    expect(android.expiresAt.toISOString()).toBe("2026-08-04T12:00:00.000Z");
    await expect(
      service.authorizeTenant(created.token, "tenant-a"),
    ).resolves.toEqual(
      expect.objectContaining({
        membership: expect.objectContaining({ tenantId: "tenant-a" }),
      }),
    );
  });

  it("denies a revoked membership even with a valid session", async () => {
    const repository = {
      findSessionByDigest: vi.fn(async () => ({
        sessionId: "session-a",
        userId: "user-a",
        email: "owner.a@example.test",
        userStatus: "active" as const,
        expiresAt: new Date("2026-07-05T20:00:00.000Z"),
        revokedAt: null,
      })),
      touchSession: vi.fn(),
      findLiveMembership: vi.fn(async () => null),
    } as unknown as SessionRepository;
    const service = new SessionService(
      repository,
      async () => true,
      () => new Date("2026-07-05T12:00:00.000Z"),
    );
    await expect(
      service.authorizeTenant("valid-token", "tenant-a"),
    ).rejects.toBeInstanceOf(TenantAccessDeniedError);
  });

  it("returns only active authorized tenants and their active primary locations for mobile context", async () => {
    const repository: SessionRepository = {
      findCredential: vi.fn(),
      insertSession: vi.fn(),
      findSessionByDigest: vi.fn(async () => ({
        sessionId: "session-m",
        userId: "user-m",
        email: "op@komanda.test",
        userStatus: "active" as const,
        expiresAt: new Date("2026-09-04T12:00:00.000Z"),
        revokedAt: null,
      })),
      touchSession: vi.fn(),
      revokeSession: vi.fn(),
      findLiveMembership: vi.fn(),
      listLiveMemberships: vi.fn(async () => [
        {
          id: "mem-1",
          tenantId: "tenant-active-1",
          role: "admin" as const,
          status: "active" as const,
          tenantStatus: "active" as const,
          tenantName: "Pizzeria Uno",
          tenantSlug: "pizzeria-uno",
          tenantPreset: "gastronomy" as const,
        },
        {
          id: "mem-2",
          tenantId: "tenant-suspended",
          role: "owner" as const,
          status: "active" as const,
          tenantStatus: "suspended" as const,
          tenantName: "Suspended Bar",
          tenantSlug: "suspended-bar",
        },
        {
          id: "mem-3",
          tenantId: "tenant-onboarding",
          role: "owner" as const,
          status: "active" as const,
          tenantStatus: "onboarding" as const,
          tenantName: "New Coffee",
          tenantSlug: "new-coffee",
        },
        {
          id: "mem-4",
          tenantId: "tenant-revoked-mem",
          role: "employee" as const,
          status: "revoked" as const,
          tenantStatus: "active" as const,
          tenantName: "Old Job",
          tenantSlug: "old-job",
        },
        {
          id: "mem-5",
          tenantId: "tenant-active-no-loc",
          role: "employee" as const,
          status: "active" as const,
          tenantStatus: "active" as const,
          tenantName: "Pizzeria Dos",
          tenantSlug: "pizzeria-dos",
          tenantPreset: "express_retail" as const,
        },
      ]),
      findActivePrimaryLocation: vi.fn(async (tenantId: string) => {
        if (tenantId === "tenant-active-1") {
          return {
            id: "loc-1",
            name: "Sucursal Centro",
            timezone: "America/Argentina/Buenos_Aires",
            status: "active" as const,
          };
        }
        return null;
      }),
    };

    const service = new SessionService(
      repository,
      async () => true,
      () => new Date("2026-09-03T12:00:00.000Z"),
    );

    const context = await service.getAuthorizedMobileContext("valid-bearer-token");

    // Only active tenant with active membership should be included
    expect(context).toHaveLength(2);
    expect(context[0]).toEqual({
      id: "tenant-active-1",
      name: "Pizzeria Uno",
      slug: "pizzeria-uno",
      status: "active",
      role: "admin",
      preset: "gastronomy",
      primaryLocation: {
        id: "loc-1",
        name: "Sucursal Centro",
        timezone: "America/Argentina/Buenos_Aires",
        status: "active",
      },
    });
    expect(context[1]).toEqual({
      id: "tenant-active-no-loc",
      name: "Pizzeria Dos",
      slug: "pizzeria-dos",
      status: "active",
      role: "employee",
      preset: "express_retail",
      primaryLocation: null,
    });
  });
});
