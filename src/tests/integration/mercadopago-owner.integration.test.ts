import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { expect, it, vi } from "vitest";
import { withTenantTransaction } from "@/db/tenant-transaction";
import { createVerifiedTenantContext } from "@/lib/tenant-context/types";
import {
  MercadoPagoAccountAlreadyLinkedError,
  MercadoPagoIntegrationConflictError,
  MercadoPagoIntegrationNotFoundError,
  MercadoPagoIntegrationService,
} from "@/features/payments/application/integration.service";
import { IntegrationRepository } from "@/features/payments/infrastructure/integration.repository";
import { InvalidOwnerAccountError } from "@/features/payments/infrastructure/mercadopago-owner";

const databaseTest = process.env.DATABASE_TEST_INTEGRATION === "1" ? it : it.skip;

function business() {
  return createVerifiedTenantContext({
    tenantId: randomUUID(),
    source: "administrative",
    correlationId: randomUUID(),
    actor: { kind: "user", userId: randomUUID(), membershipId: randomUUID(), role: "owner" },
  });
}

databaseTest("binds the verified seller to one business and disconnects locally even after rotation", async () => {
  if (!process.env.DATABASE_DIRECT_URL) throw new Error("Missing test database");
  const admin = new Client({ connectionString: process.env.DATABASE_DIRECT_URL });
  const a = business();
  const b = business();
  const token = "test-only-token-" + randomUUID();
  const seller = "904831712";
  vi.stubEnv("APP_ENCRYPTION_KEY_BASE64", Buffer.alloc(32, 7).toString("base64"));
  vi.stubEnv("APP_ENCRYPTION_KEY_VERSION", "1");
  vi.stubEnv("MERCADOPAGO_CLIENT_ID", "test-client");
  vi.stubEnv("MERCADOPAGO_CLIENT_SECRET", "test-secret");
  vi.stubEnv("MERCADOPAGO_OWNER_TENANT_ID", a.tenantId);
  vi.stubEnv("MERCADOPAGO_OWNER_SELLER_ID", seller);
  vi.stubEnv("MERCADOPAGO_OWNER_ACCESS_TOKEN", token);
  const provider = vi.fn(async (url: string, init: RequestInit) => {
    expect(url).toBe("https://api.mercadopago.com/users/me");
    expect(init.method).toBe("GET");
    expect(init.headers).toMatchObject({ Authorization: "Bearer " + token });
    return Response.json({ id: Number(seller) });
  });
  vi.stubGlobal("fetch", provider);
  const service = new MercadoPagoIntegrationService();
  const current = () => withTenantTransaction(a, async tx => {
    const repository = new IntegrationRepository(tx, a.tenantId);
    const account = await repository.currentMercadoPago();
    if (!account) throw new Error("Missing integration");
    return { repository, account };
  });
  await admin.connect();
  try {
    for (const { tenantId, actor } of [a, b]) {
      if (actor.kind !== "user") throw new Error("Expected a user");
      await admin.query("INSERT INTO tenants (id,name,slug,normalized_slug,status) VALUES ($1,'Test',$2,$2,'active')",
        [tenantId, "shop-" + tenantId]);
      await admin.query("INSERT INTO users (id,email,normalized_email,status) VALUES ($1,$2,$2,'active')",
        [actor.userId, actor.userId + "@example.test"]);
      await admin.query("INSERT INTO tenant_memberships (id,tenant_id,user_id,role) VALUES ($1,$2,$3,'owner')",
        [actor.membershipId, tenantId, actor.userId]);
    }
    expect(await service.getStatus(b)).not.toHaveProperty("ownerAccountHint");
    await expect(service.connectOwner(b, 1)).rejects.toThrow(MercadoPagoIntegrationNotFoundError);
    expect(provider).not.toHaveBeenCalled();
    expect(await service.getStatus(a)).toMatchObject({ ownerAccountHint: "...1712" });

    const linked = await service.connectOwner(a, 1);
    expect(linked).toMatchObject({ status: "active", connectionMode: "owner", version: 1, expiresAt: null });
    expect(JSON.stringify(linked)).not.toContain(token);
    const { account, repository } = await current();
    expect(repository.readCredential(account)).toEqual({
      kind: "owner", userId: seller, fingerprint: expect.any(String),
    });
    expect(repository.decryptTokens(account).accessToken).toBe(token);
    await expect(service.connectOwner(a, 1)).rejects.toThrow(MercadoPagoIntegrationConflictError);

    vi.stubEnv("MERCADOPAGO_OWNER_TENANT_ID", b.tenantId);
    expect(() => repository.decryptTokens(account)).toThrow(InvalidOwnerAccountError);
    await expect(service.connectOwner(b, 1)).rejects.toThrow(MercadoPagoAccountAlreadyLinkedError);
    expect((await service.getStatus(b)).status).toBe("pending");
    vi.stubEnv("MERCADOPAGO_OWNER_TENANT_ID", a.tenantId);
    vi.stubEnv("MERCADOPAGO_OWNER_ACCESS_TOKEN", "different-token");
    expect(() => repository.decryptTokens(account)).toThrow(InvalidOwnerAccountError);
    expect(await service.getStatus(a)).toMatchObject({ ownerCredentialUnavailable: true });

    const calls = provider.mock.calls.length;
    expect(await service.revoke(a, linked.version)).toEqual({
      localRevoked: true, remoteConfirmed: false, version: 2,
    });
    expect(provider).toHaveBeenCalledTimes(calls);
    vi.stubEnv("MERCADOPAGO_OWNER_ACCESS_TOKEN", token);
    const revoked = await current();
    expect(() => revoked.repository.decryptTokens(revoked.account)).toThrow(InvalidOwnerAccountError);
    await expect(service.connectOwner(a, 1)).rejects.toThrow(MercadoPagoIntegrationConflictError);
    expect(await service.connectOwner(a, 2)).toMatchObject({ version: 3, status: "active" });
  } finally {
    for (const { tenantId, actor } of [a, b]) {
      await admin.query("DELETE FROM public_search_tenants WHERE tenant_id=$1", [tenantId]);
      await admin.query("DELETE FROM integration_accounts WHERE tenant_id=$1", [tenantId]);
      await admin.query("DELETE FROM tenant_memberships WHERE tenant_id=$1", [tenantId]);
      await admin.query("DELETE FROM tenants WHERE id=$1", [tenantId]);
      if (actor.kind === "user") await admin.query("DELETE FROM users WHERE id=$1", [actor.userId]);
    }
    await admin.end();
  }
});
