import "server-only";
import { randomUUID } from "node:crypto";
import { and, eq, gt, isNotNull, lt, sql } from "drizzle-orm";
import {
  carts,
  tenantOrders,
  integrationAccounts,
  paymentAttempts,
  providerResourceRoutes,
} from "@/db/schema";
import {
  withPlatformServiceTransaction,
  withTenantTransaction,
  type TenantTransaction,
} from "@/db/tenant-transaction";
import { createVerifiedTenantContext, type TenantContext } from "@/lib/tenant-context/types";
import { appendOutboxEvent } from "@/lib/outbox/outbox.service";
import { PublicTenantService } from "@/features/tenancy/application/public-tenant.service";
import { transferMatches, type AliasStatus } from "../domain/alias-transfer";
import { AliasPaymentClient, AliasProviderError } from "../infrastructure/alias.client";
import { enabledAccount } from "../infrastructure/alias.repository";
import { IntegrationRepository, WebhookRoutingRepository } from "../infrastructure/integration.repository";
import { materializeApprovedPayment, type MercadoPagoPayment } from "./mercadopago-webhook.service";

type Attempt = typeof paymentAttempts.$inferSelect;
const SCAN_INTERVAL = 4500;
const GRACE_MS = 90_000;

function workerContext(tenantId: string, correlationId: string = randomUUID()) {
  return createVerifiedTenantContext({
    tenantId,
    correlationId,
    source: "background",
    actor: { kind: "service", serviceId: "payment:alias" },
  });
}

export async function aliasAvailable(tenantSlug: string, correlationId: string) {
  const tenant = await new PublicTenantService().resolve(tenantSlug);
  if (tenant.currency !== "ARS" || tenant.preset === "express_retail") return false;
  return withTenantTransaction(workerContext(tenant.id, correlationId), async (tx) => {
    const repo = new IntegrationRepository(tx, tenant.id);
    return (
      !!enabledAccount(await repo.currentMercadoPago(), new Date()) &&
      (await repo.hasOnlinePaymentsEntitlement())
    );
  });
}

function attemptFilter(tenantId: string, id: string) {
  return and(
    eq(paymentAttempts.tenantId, tenantId),
    eq(paymentAttempts.id, id),
    isNotNull(paymentAttempts.aliasQuote),
  );
}

function pendingFilter(tenantId: string) {
  return and(
    eq(paymentAttempts.tenantId, tenantId),
    eq(paymentAttempts.status, "pending"),
    isNotNull(paymentAttempts.aliasQuote),
  );
}

async function review(tx: TenantTransaction, attempt: Attempt, reason: string) {
  await tx
    .update(paymentAttempts)
    .set({ status: "verification_required", failureCode: reason, updatedAt: new Date() })
    .where(attemptFilter(attempt.tenantId, attempt.id));
}

async function settle(
  context: TenantContext,
  candidate: Attempt,
  result: "ambiguous" | "expired" | "disconnected" | "overdue" | MercadoPagoPayment,
) {
  const { tenantId } = context;
  return withTenantTransaction(context, async (tx) => {
    const [account] = await tx
      .select()
      .from(integrationAccounts)
      .where(
        and(
          eq(integrationAccounts.tenantId, tenantId),
          eq(integrationAccounts.id, candidate.integrationAccountId),
        ),
      )
      .for("update");
    const routing = new WebhookRoutingRepository(tx);
    const attempt = await routing.findPaymentAttempt({
      tenantId,
      integrationAccountId: candidate.integrationAccountId,
      attemptId: candidate.id,
    });
    if (!attempt?.aliasQuote || attempt.status !== "pending") return;
    const config = enabledAccount(account, new Date());
    if (
      !config ||
      account.providerAccountId !== attempt.aliasQuote.sellerId ||
      attempt.aliasQuote.verifiedAt !== config.verifiedAt ||
      result === "disconnected"
    ) {
      return review(tx, attempt, "alias_disconnected");
    }
    if (result === "overdue") return review(tx, attempt, "alias_overdue");
    if (result === "ambiguous") return review(tx, attempt, "alias_ambiguous");
    if (result === "expired") {
      await tx
        .update(paymentAttempts)
        .set({ status: "failed", failureCode: "alias_expired", updatedAt: new Date() })
        .where(attemptFilter(tenantId, attempt.id));
      await tx
        .update(carts)
        .set({ status: "validated", updatedAt: new Date() })
        .where(
          and(
            eq(carts.tenantId, tenantId),
            eq(carts.id, attempt.cartId),
            eq(carts.status, "checkout_started"),
          ),
        );
      return;
    }

    const providerPaymentId = String(result.id);
    // The global provider/resource PK makes this a one-time claim, even across workers and merchants.
    const [claim] = await tx
      .insert(providerResourceRoutes)
      .values({
        provider: "mercadopago",
        resourceType: "payment",
        externalId: providerPaymentId,
        tenantId,
        integrationAccountId: account.id,
        localResourceId: attempt.id,
      })
      .onConflictDoNothing()
      .returning({ id: providerResourceRoutes.localResourceId });
    if (!claim) return review(tx, attempt, "alias_already_claimed");
    const updated = await routing.updatePaymentAttemptFromWebhook({
      tenantId,
      integrationAccountId: account.id,
      paymentAttemptId: attempt.id,
      providerPaymentId,
      status: "approved",
      processedAt: new Date(result.date_approved!),
    });
    if (!updated) throw new Error("Could not claim payment attempt.");
    await materializeApprovedPayment(tx, context, updated, result, `alias:${providerPaymentId}`);
    await appendOutboxEvent(tx, context, {
      aggregateType: "payment_attempt",
      aggregateId: attempt.id,
      eventType: "mercadopago.payment.updated",
      payload: { status: "approved", method: "mp_alias" },
    });
  });
}

export class AliasReconciler {
  constructor(
    private readonly client = new AliasPaymentClient(),
    private readonly now = () => new Date(),
  ) {}

  async scan(context: TenantContext) {
    const { tenantId } = context;
    const now = this.now();
    // One search per seller and interval, independent of how many browsers are polling.
    // No network operation runs with a DB transaction open.
    const scan = await withTenantTransaction(context, async (tx) => {
      const [account] = await tx
        .update(integrationAccounts)
        .set({ aliasScannedAt: now })
        .where(
          and(
            eq(integrationAccounts.tenantId, tenantId),
            eq(integrationAccounts.provider, "mercadopago"),
            sql`(${integrationAccounts.aliasScannedAt} is null or ${integrationAccounts.aliasScannedAt} < ${new Date(now.getTime() - SCAN_INTERVAL).toISOString()}::timestamptz)`,
          ),
        )
        .returning();
      if (!account) return null;
      const pending = await tx.select().from(paymentAttempts).where(pendingFilter(tenantId));
      if (!pending.length) return null;
      const repo = new IntegrationRepository(tx, tenantId);
      const config = enabledAccount(account, now);
      return { pending, account, config, token: config ? repo.decryptTokens(account).accessToken : null };
    });
    if (!scan) return;
    const { account, config, pending, token } = scan;
    const active: Attempt[] = [];
    for (const attempt of pending) {
      if (
        !config ||
        !token ||
        attempt.aliasQuote?.sellerId !== account.providerAccountId ||
        attempt.aliasQuote.verifiedAt !== config.verifiedAt ||
        attempt.integrationAccountId !== account.id
      ) {
        await settle(context, attempt, "disconnected");
      } else if (now.getTime() - attempt.aliasExpiresAt!.getTime() > 3600_000) {
        // A prolonged outage must not send an hour-old order straight to the kitchen.
        await settle(context, attempt, "overdue");
      } else active.push(attempt);
    }
    if (!active.length || !token) return;
    const since = new Date(Math.min(...active.map((a) => a.createdAt.getTime())));
    const payments = await this.client.search(token, account.providerAccountId, since, now).catch(() => {
      throw new AliasProviderError();
    });
    let failed = false;
    for (const attempt of active) {
      const window = {
        sellerId: account.providerAccountId,
        amount: attempt.amount,
        startsAt: attempt.createdAt.getTime(),
        expiresAt: attempt.aliasExpiresAt!.getTime(),
      };
      const ids = transferMatches(payments, window);
      if (ids.length > 1) await settle(context, attempt, "ambiguous");
      else if (ids.length === 1) {
        const detail = await this.client.confirm(token, ids[0], window).catch(() => null);
        if (!detail) {
          failed = true;
          continue;
        }
        await settle(context, attempt, detail);
      } else if (now.getTime() >= window.expiresAt + GRACE_MS) {
        await settle(context, attempt, "expired");
      }
    }
    if (failed) throw new AliasProviderError();
  }

  async status(tenantSlug: string, id: string, correlationId: string): Promise<AliasStatus | null> {
    const tenant = await new PublicTenantService().resolve(tenantSlug);
    const context = workerContext(tenant.id, correlationId);
    const read = () =>
      withTenantTransaction(context, async (tx) => {
        const [row] = await tx.select().from(paymentAttempts).where(attemptFilter(tenant.id, id)).limit(1);
        return row;
      });
    let row = await read();
    if (row?.status === "pending") {
      await this.scan(context);
      row = await read();
    }
    if (!row?.aliasQuote || !row.aliasExpiresAt) return null;
    if (row.status === "approved" && row.providerPaymentId) {
      const [order] = await withTenantTransaction(context, (tx) =>
        tx
          .select({
            id: tenantOrders.id,
            pickupPin: tenantOrders.pickupPin,
          })
          .from(tenantOrders)
          .where(
            and(
              eq(tenantOrders.tenantId, tenant.id),
              eq(tenantOrders.paymentAttemptId, id),
              eq(tenantOrders.paymentStatus, "paid"),
              eq(tenantOrders.tender, "mp_alias"),
            ),
          )
          .limit(1),
      );
      if (!order?.pickupPin) return { status: "verification_required" };
      return { status: "approved", orderId: order.id, tenantId: tenant.id, pickupPin: order.pickupPin };
    }
    if (row.failureCode === "alias_expired") return { status: "expired" };
    if (row.status !== "pending") return { status: "verification_required" };
    return {
      status: "pending",
      amount: row.amount,
      originalAmount: row.aliasQuote.originalAmount,
      alias: row.aliasQuote.alias,
      holder: row.aliasQuote.holder,
      expiresAt: row.aliasExpiresAt.toISOString(),
    };
  }
}

// Rotate batches so a slow seller cannot indefinitely exclude another merchant.
let lastTenantId: string | undefined;
export async function scanAliasTransfers(limit = 50) {
  const candidates = await withPlatformServiceTransaction(
    {
      serviceId: "payment:reconciliation-scanner",
      correlationId: randomUUID(),
    },
    (tx) =>
      tx
        .selectDistinct({ tenantId: paymentAttempts.tenantId })
        .from(paymentAttempts)
        .where(
          and(
            eq(paymentAttempts.status, "pending"),
            isNotNull(paymentAttempts.aliasQuote),
            lt(paymentAttempts.createdAt, new Date()),
            lastTenantId ? gt(paymentAttempts.tenantId, lastTenantId) : undefined,
          ),
        )
        .orderBy(paymentAttempts.tenantId)
        .limit(limit),
  );
  lastTenantId = candidates.length === limit ? candidates.at(-1)?.tenantId : undefined;
  const reconciler = new AliasReconciler();
  let failures = 0;
  for (let i = 0; i < candidates.length; i += 4) {
    const batch = candidates.slice(i, i + 4);
    const results = await Promise.allSettled(
      batch.map((row) => reconciler.scan(workerContext(row.tenantId))),
    );
    failures += results.filter((result) => result.status === "rejected").length;
  }
  return { scanned: candidates.length, failures };
}
