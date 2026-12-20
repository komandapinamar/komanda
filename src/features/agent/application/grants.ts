import "server-only";
import { randomUUID } from "node:crypto";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { agentGrants, tenantMemberships, tenants, users } from "@/db/schema";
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
  registeredClient,
  credential,
  digest,
  requestedScopes,
  resource,
  type Authorization,
  type TokenRequest,
} from "../domain/oauth";

type Grant = typeof agentGrants.$inferSelect;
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
    action: "utcp." + action,
    resourceType: "agent_grant",
    resourceId: grantId,
    outcome,
  });
}

export async function authorize(context: TenantContext, input: Authorization, selected: string[]) {
  const actor = context.actor;
  if (actor.kind !== "user") return null;
  const scopes = allowedScopes(actor.role, requestedScopes(input)).filter((s) =>
    selected.includes(s),
  );
  if (!scopes.length || selected.some((s) => !scopes.some((scope) => scope === s))) return null;
  const id = randomUUID();
  const code = credential(id);
  await withTenantTransaction(context, async (tx) => {
    await tx.insert(agentGrants).values({
      id,
      tenantId: context.tenantId,
      userId: actor.userId,
      membershipId: actor.membershipId,
      scopes,
      clientId: input.client_id,
      redirectUri: input.redirect_uri,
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
    .update(agentGrants)
    .set({
      revokedAt: new Date(),
      proposal: null,
      codeDigest: null,
      refreshDigest: null,
      accessDigest: null,
      spentRefresh: [],
    })
    .where(and(eq(agentGrants.id, id), eq(agentGrants.tenantId, context.tenantId)));
}

export function currentRegistration() {
  const client = registeredClient();
  return client
    ? and(
        eq(agentGrants.resource, resource()),
        eq(agentGrants.clientId, client.id),
        eq(agentGrants.redirectUri, client.redirectUri),
      )
    : sql`false`;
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
    await tx.execute(sql`select set_config('app.agent_digest', ${hash}, true)`);
    const [identity] = await tx
      .select({ tenantId: agentGrants.tenantId, userId: agentGrants.userId })
      .from(agentGrants)
      .where(eq(agentGrants.id, id));
    if (!identity) return null;
    const { tenantId, userId } = identity;
    await tx.execute(sql`select set_config('app.agent_digest', '', true),
      set_config('app.tenant_id', ${tenantId}, true), set_config('app.user_id', ${userId}, true)`);
    const [grant] = await tx
      .select()
      .from(agentGrants)
      .where(
        and(
          eq(agentGrants.id, id),
          eq(agentGrants.tenantId, tenantId),
          eq(agentGrants.userId, userId),
          currentRegistration(),
          isNull(agentGrants.revokedAt),
          gt(agentGrants.expiresAt, new Date()),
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
  return withCredential(
    refresh ? input.refresh_token : input.code,
    async (session, grant, hash) => {
      const { permissions, context, tx, grantId } = session;
      if (grant.clientId !== input.client_id) return null;
      if (refresh) {
        if (grant.spentRefresh.includes(hash)) {
          await revoke(tx, context, grantId);
          await audit(tx, context, grantId, "refresh_replay", "denied");
          return null;
        }
        if (grant.refreshDigest !== hash) return null;
      } else if (
        grant.codeDigest !== hash ||
        grant.redirectUri !== input.redirect_uri ||
        grant.challenge !== digest(input.code_verifier)
      ) {
        return null;
      }
      if (!permissions.length) return null;
      const accessToken = credential(grantId);
      const refreshToken = credential(grantId);
      const expiresAt = refresh
        ? grant.expiresAt
        : new Date(grant.createdAt.getTime() + 30 * 86400_000);
      const seconds = Math.min(
        accessLifetime,
        Math.floor((expiresAt.getTime() - Date.now()) / 1000),
      );
      if (seconds <= 0) return null;
      await tx
        .update(agentGrants)
        .set({
          codeDigest: null,
          accessDigest: digest(accessToken),
          refreshDigest: digest(refreshToken),
          spentRefresh: refresh ? [...grant.spentRefresh, hash] : [],
          accessExpiresAt: new Date(Date.now() + seconds * 1000),
          expiresAt,
          scopes: permissions,
        })
        .where(and(eq(agentGrants.tenantId, context.tenantId), eq(agentGrants.id, grantId)));
      await audit(tx, context, grantId, refresh ? "renew" : "connect");
      return {
        access_token: accessToken,
        refresh_token: refreshToken,
        token_type: "Bearer",
        expires_in: seconds,
        scope: permissions.join(" "),
      };
    },
  );
}

export function withAccess<T>(value: string, run: (session: AgentSession) => Promise<T>) {
  return withCredential(value, (session, grant, hash) => {
    if (
      hash !== grant.accessDigest ||
      !grant.accessExpiresAt ||
      grant.accessExpiresAt <= new Date()
    ) {
      return Promise.resolve(null);
    }
    return run(session);
  });
}
