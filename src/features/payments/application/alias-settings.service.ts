import "server-only";
import { randomInt } from "node:crypto";
import { and, desc, eq, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import { integrationAccounts, paymentAttempts } from "@/db/schema";
import { withTenantTransaction } from "@/db/tenant-transaction";
import { centsToMoney } from "@/features/cart/domain/cart.rules";
import { requireOwner } from "@/lib/authorization/role-guard";
import type { TenantContext } from "@/lib/tenant-context/types";
import { appendAuditEvent } from "@/lib/audit/audit.service";
import type { AliasConfig } from "../domain/alias-transfer";
import { AliasPaymentClient, AliasProviderError } from "../infrastructure/alias.client";
import { AliasConflict } from "../infrastructure/alias.repository";
import { IntegrationRepository } from "../infrastructure/integration.repository";

export class AliasOriginUnclear extends AliasConflict {}

const actionSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("start"),
      alias: z
        .string()
        .trim()
        .toLowerCase()
        .regex(/^(?!\d+$)[a-z0-9.-]{6,20}$/),
      holder: z
        .string()
        .trim()
        .min(2)
        .max(100)
        .regex(/^[\p{L}\p{M}\d .,'&()-]+$/u),
    })
    .strict(),
  z.object({ action: z.literal("verify") }).strict(),
  z.object({ action: z.literal("disable") }).strict(),
]);

export async function aliasSettings(context: TenantContext) {
  requireOwner(context);
  return withTenantTransaction(context, async (tx) => {
    const account = await new IntegrationRepository(tx, context.tenantId).currentMercadoPago();
    const reviews = await tx
      .select({
        id: paymentAttempts.id,
        amount: paymentAttempts.amount,
        createdAt: paymentAttempts.createdAt,
        name: sql<string>`${paymentAttempts.customerSnapshot}->>'name'`,
      })
      .from(paymentAttempts)
      .where(
        and(
          eq(paymentAttempts.tenantId, context.tenantId),
          isNotNull(paymentAttempts.aliasQuote),
          eq(paymentAttempts.status, "verification_required"),
        ),
      )
      .orderBy(desc(paymentAttempts.createdAt))
      .limit(20);
    return { config: account?.status === "active" ? account.aliasConfig : null, reviews };
  });
}

export async function changeAliasSettings(
  context: TenantContext,
  input: unknown,
  client = new AliasPaymentClient(),
) {
  requireOwner(context);
  const command = actionSchema.parse(input);
  const { tenantId } = context;
  const now = new Date();
  const { account, token } = await withTenantTransaction(context, async (tx) => {
    const repo = new IntegrationRepository(tx, tenantId);
    const account = await repo.currentMercadoPago();
    if (
      !account ||
      account.status !== "active" ||
      (command.action !== "disable" &&
        ((account.expiresAt && account.expiresAt <= now) || !(await repo.hasOnlinePaymentsEntitlement())))
    ) {
      throw new AliasConflict();
    }
    return { account, token: command.action === "verify" ? repo.decryptTokens(account).accessToken : "" };
  });

  let config: AliasConfig | null = null;
  if (command.action === "start") {
    if (account.aliasConfig && "verifiedAt" in account.aliasConfig) throw new AliasConflict();
    config = {
      alias: command.alias,
      holder: command.holder,
      challenge: {
        amount: centsToMoney(randomInt(1001, 9999)),
        startedAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + 600_000).toISOString(),
      },
    };
  } else if (command.action === "verify") {
    const previous = account.aliasConfig;
    if (!previous || !("challenge" in previous)) throw new AliasConflict();
    const { challenge } = previous;
    if (Date.parse(challenge.expiresAt) <= now.getTime()) throw new AliasConflict();
    const window = {
      sellerId: account.providerAccountId,
      amount: challenge.amount,
      startsAt: Date.parse(challenge.startedAt),
      expiresAt: Date.parse(challenge.expiresAt),
    };
    try {
      const rows = await client.search(token, window.sellerId, new Date(window.startsAt), now);
      const match = await client.resolve(token, rows, window);
      if (match === "none") return aliasSettings(context);
      if (match === "unverified_origin") throw new AliasOriginUnclear();
      if (match === "ambiguous") throw new AliasConflict();
    } catch (error) {
      if (error instanceof AliasConflict) throw error;
      throw new AliasProviderError();
    }
    config = { alias: previous.alias, holder: previous.holder, verifiedAt: now.toISOString() };
  }

  await withTenantTransaction(context, async (tx) => {
    const [saved] = await tx
      .update(integrationAccounts)
      .set({
        aliasConfig: config,
        updatedAt: now,
        aliasScannedAt: null,
      })
      .where(
        and(
          eq(integrationAccounts.tenantId, tenantId),
          eq(integrationAccounts.id, account.id),
          eq(integrationAccounts.status, "active"),
          eq(integrationAccounts.version, account.version),
          sql`${integrationAccounts.aliasConfig} is not distinct from ${account.aliasConfig ? JSON.stringify(account.aliasConfig) : null}::jsonb`,
        ),
      )
      .returning({ id: integrationAccounts.id });
    if (!saved) throw new AliasConflict();
    if (!config) {
      await tx
        .update(paymentAttempts)
        .set({ status: "verification_required", failureCode: "alias_disabled", updatedAt: now })
        .where(
          and(
            eq(paymentAttempts.tenantId, tenantId),
            eq(paymentAttempts.integrationAccountId, account.id),
            isNotNull(paymentAttempts.aliasQuote),
            eq(paymentAttempts.status, "pending"),
          ),
        );
    }
    await appendAuditEvent(tx, context, {
      action: `mercadopago.alias.${command.action}`,
      resourceType: "integration_account",
      resourceId: account.id,
      outcome: "allowed",
      metadata: {},
    });
  });
  return aliasSettings(context);
}
