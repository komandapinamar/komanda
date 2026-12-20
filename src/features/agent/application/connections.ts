import "server-only";
import { and, desc, eq, gt, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import { agentGrants } from "@/db/schema";
import { withTenantTransaction } from "@/db/tenant-transaction";
import { CatalogService } from "@/features/catalog/application/catalog.service";
import { requireOwnerOrAdmin } from "@/lib/authorization/role-guard";
import type { TenantContext } from "@/lib/tenant-context/types";
import { allowedScopes } from "../domain/permissions";
import { audit, currentRegistration, revoke } from "./grants";

export const decision = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("revoke"), grantId: z.uuid() }),
  z.strictObject({ action: z.enum(["approve", "discard"]), grantId: z.uuid(), proposalId: z.uuid() }),
]);
export type Decision = z.infer<typeof decision>;

function owner(context: TenantContext) {
  const actor = context.actor;
  if (actor.kind !== "user" || context.source !== "administrative")
    throw new Error("Invalid agent manager");
  return {
    actor,
    where: and(
      eq(agentGrants.tenantId, context.tenantId),
      eq(agentGrants.userId, actor.userId),
      eq(agentGrants.membershipId, actor.membershipId),
      isNull(agentGrants.revokedAt),
      currentRegistration(),
      gt(agentGrants.expiresAt, new Date()),
    ),
  };
}

export function connections(context: TenantContext) {
  const { actor, where } = owner(context);
  return withTenantTransaction(context, async (tx) => {
    const rows = await tx
      .select({
        id: agentGrants.id,
        scopes: agentGrants.scopes,
        createdAt: agentGrants.createdAt,
        expiresAt: agentGrants.expiresAt,
        proposal: agentGrants.proposal,
      })
      .from(agentGrants)
      .where(and(where, isNotNull(agentGrants.accessDigest)))
      .orderBy(desc(agentGrants.createdAt));
    return rows.map((row) => {
      const scopes = allowedScopes(actor.role, row.scopes);
      return {
        id: row.id,
        scopes,
        createdAt: row.createdAt.toISOString(),
        expiresAt: row.expiresAt.toISOString(),
        proposal:
          scopes.includes("catalog:draft") &&
          row.proposal &&
          Date.parse(row.proposal.expiresAt) > Date.now()
            ? row.proposal
            : null,
      };
    });
  });
}
export type Connection = Awaited<ReturnType<typeof connections>>[number];

export function decide(context: TenantContext, input: Decision) {
  const { actor, where } = owner(context);
  return withTenantTransaction(context, async (tx) => {
    const target = and(where, eq(agentGrants.id, input.grantId));
    const [row] = await tx.select().from(agentGrants).where(target).for("update");
    if (!row) return null;
    if (input.action === "revoke") {
      await revoke(tx, context, row.id);
      await audit(tx, context, row.id, "revoke");
      return "revoked";
    }
    requireOwnerOrAdmin(context);
    const proposal = row.proposal;
    if (
      !allowedScopes(actor.role, row.scopes).includes("catalog:draft") ||
      !proposal ||
      proposal.id !== input.proposalId ||
      Date.parse(proposal.expiresAt) <= Date.now()
    )
      return null;
    // Keep the lock until both the catalog import and the approval have committed.
    let result = "discarded";
    if (input.action === "approve") {
      const imported = await new CatalogService().importMenu(context, { rows: [proposal.product] }, tx);
      result = imported.skipped ? "duplicate" : "created";
    }
    await tx.update(agentGrants).set({ proposal: null }).where(target);
    await audit(tx, context, row.id, "proposal." + result);
    return result;
  });
}
