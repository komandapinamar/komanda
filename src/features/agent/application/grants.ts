import "server-only";
import { randomUUID } from "node:crypto";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { mcpGrants, tenantMemberships, tenants, users } from "@/db/schema";
import {
  withIdentityTransaction,
  withTenantTransaction,
  type TenantTransaction,
} from "@/db/tenant-transaction";
import { appendAuditEvent } from "@/lib/audit/audit.service";
import { createVerifiedTenantContext, type TenantContext } from "@/lib/tenant-context/types";
import { allowedScopes, type Scope } from "../domain/permissions";
import {
  accessLifetime,
  chatgptMetadataUrl,
  redirectUri,
  credential,
  digest,
  requestedScopes,
  resource,
  type Authorization,
  type TokenRequest,
} from "../domain/oauth";

type Grant = typeof mcpGrants.$inferSelect;
export type AgentSession = {
  tx: TenantTransaction;
  context: TenantContext;
  grantId: string;
  permissions: Scope[];
  business: { name: string; slug: string; currency: string; timezone: string };
};

export function audit(
  tx: TenantTransaction,
  context: TenantContext,
  grantId: string,
  action: string,
  outcome: "allowed" | "denied" = "allowed",
) {
  return appendAuditEvent(tx, context, {
    action: "mcp." + action,
    resourceType: "mcp_grant",
    resourceId: grantId,
    outcome,
  });
}

// Only this pinned HTTPS document may identify a dynamic client. No user URL,
// credentials, cookies or redirects are ever forwarded during discovery.
export async function registeredClient(input: Authorization) {
  if (input.client_id !== chatgptMetadataUrl) return true;
  try {
    const response = await fetch(chatgptMetadataUrl, {
      redirect: "error",
      credentials: "omit",
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return false;
    const doc = z
      .object({
        client_id: z.literal(chatgptMetadataUrl),
        redirect_uris: z.array(z.string()),
        token_endpoint_auth_methods_supported: z.array(z.string()).optional(),
        token_endpoint_auth_method: z.string().optional(),
      })
      .parse(await response.json());
    const methods = doc.token_endpoint_auth_methods_supported ?? [doc.token_endpoint_auth_method];
    return doc.redirect_uris.includes(redirectUri) && methods.includes("none");
  } catch {
    return false;
  }
}

export async function authorize(context: TenantContext, input: Authorization, selected: string[]) {
  const actor = context.actor;
  if (actor.kind !== "user") return null;
  const scopes = allowedScopes(actor.role, requestedScopes(input)).filter((s) => selected.includes(s));
  if (!scopes.length || selected.some((s) => !scopes.some((scope) => scope === s))) return null;
  const id = randomUUID();
  const code = credential(id);
  await withTenantTransaction(context, async (tx) => {
    await tx.insert(mcpGrants).values({
      id,
      tenantId: context.tenantId,
      userId: actor.userId,
      membershipId: actor.membershipId,
      scopes,
      clientId: input.client_id,
      resource: input.resource,
      challenge: input.code_challenge,
      codeDigest: digest(code),
      expiresAt: new Date(Date.now() + 5 * 60_000),
    });
    await audit(tx, context, id, "consent");
  });
  return code;
}

export function revoke(tx: TenantTransaction, context: TenantContext, id: string) {
  return tx
    .update(mcpGrants)
    .set({
      revokedAt: new Date(),
      proposal: null,
      codeDigest: null,
      refreshDigest: null,
      accessDigest: null,
      spentRefresh: [],
    })
    .where(and(eq(mcpGrants.id, id), eq(mcpGrants.tenantId, context.tenantId)));
}

// Identity is bootstrapped by a digest-only SELECT policy. All subsequent work,
// including the lock, uses the ordinary tenant + user policy in this transaction.
async function withCredential<T>(
  value: string,
  run: (session: AgentSession, row: Grant, hash: string) => Promise<T>,
) {
  const [id, secret, ...rest] = value.split(".");
  if (!z.uuid().safeParse(id).success || !secret || !/^[\w-]{43}$/.test(secret) || rest.length)
    return null;
  const hash = digest(value);
  const correlationId = randomUUID();
  return withIdentityTransaction({ correlationId }, async (tx) => {
    await tx.execute(sql`select set_config('app.mcp_digest', ${hash}, true)`);
    const [identity] = await tx
      .select({ tenantId: mcpGrants.tenantId, userId: mcpGrants.userId })
      .from(mcpGrants)
      .where(eq(mcpGrants.id, id));
    if (!identity) return null;
    const { tenantId, userId } = identity;
    await tx.execute(sql`select set_config('app.mcp_digest', '', true),
      set_config('app.tenant_id', ${tenantId}, true), set_config('app.user_id', ${userId}, true)`);
    const [grant] = await tx
      .select()
      .from(mcpGrants)
      .where(
        and(
          eq(mcpGrants.id, id),
          eq(mcpGrants.tenantId, tenantId),
          eq(mcpGrants.userId, userId),
          eq(mcpGrants.resource, resource()),
          isNull(mcpGrants.revokedAt),
          gt(mcpGrants.expiresAt, new Date()),
        ),
      )
      .for("update");
    if (!grant) return null;
    const [member] = await tx
      .select({
        role: tenantMemberships.role,
        name: tenants.name,
        slug: tenants.slug,
        currency: tenants.defaultCurrency,
        timezone: tenants.defaultTimezone,
      })
      .from(tenantMemberships)
      .innerJoin(tenants, eq(tenants.id, tenantMemberships.tenantId))
      .innerJoin(users, eq(users.id, tenantMemberships.userId))
      .where(
        and(
          eq(tenantMemberships.tenantId, tenantId),
          eq(tenantMemberships.userId, userId),
          eq(tenantMemberships.id, grant.membershipId),
          eq(tenantMemberships.status, "active"),
          eq(users.status, "active"),
          eq(tenants.status, "active"),
        ),
      );
    if (!member) return null;
    const { role, ...business } = member;
    const context = createVerifiedTenantContext({
      tenantId,
      correlationId,
      source: "agent",
      actor: { kind: "user", userId, membershipId: grant.membershipId, role },
    });
    return run(
      { tx, business, context, grantId: id, permissions: allowedScopes(role, grant.scopes) },
      grant,
      hash,
    );
  });
}

export function exchange(input: TokenRequest) {
  const refresh = input.grant_type === "refresh_token";
  return withCredential(refresh ? input.refresh_token : input.code, async (session, grant, hash) => {
    const { permissions, context, tx, grantId } = session;
    if (grant.clientId !== input.client_id) return null;
    if (refresh) {
      if (grant.spentRefresh.includes(hash)) {
        await revoke(tx, context, grantId);
        await audit(tx, context, grantId, "refresh_replay", "denied");
        return null;
      }
      if (grant.refreshDigest !== hash) return null;
    } else if (grant.codeDigest !== hash || grant.challenge !== digest(input.code_verifier)) {
      return null;
    }
    if (!permissions.length) return null;
    const accessToken = credential(grantId);
    const refreshToken = credential(grantId);
    const expiresAt = refresh ? grant.expiresAt : new Date(grant.createdAt.getTime() + 30 * 86400_000);
    const seconds = Math.min(accessLifetime, Math.floor((expiresAt.getTime() - Date.now()) / 1000));
    if (seconds <= 0) return null;
    await tx
      .update(mcpGrants)
      .set({
        codeDigest: null,
        accessDigest: digest(accessToken),
        refreshDigest: digest(refreshToken),
        spentRefresh: refresh ? [...grant.spentRefresh, hash] : [],
        accessExpiresAt: new Date(Date.now() + seconds * 1000),
        expiresAt,
        scopes: permissions,
      })
      .where(and(eq(mcpGrants.tenantId, context.tenantId), eq(mcpGrants.id, grantId)));
    await audit(tx, context, grantId, refresh ? "renew" : "connect");
    return {
      access_token: accessToken,
      refresh_token: refreshToken,
      token_type: "Bearer",
      expires_in: seconds,
      scope: permissions.join(" "),
    };
  });
}

export function withAccess<T>(value: string, run: (session: AgentSession) => Promise<T>) {
  return withCredential(value, (session, grant, hash) => {
    if (hash !== grant.accessDigest || !grant.accessExpiresAt || grant.accessExpiresAt <= new Date()) {
      return Promise.resolve(null);
    }
    return run(session);
  });
}
