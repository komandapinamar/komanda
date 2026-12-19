import "server-only";
import { randomUUID } from "node:crypto";
import { and, asc, eq, isNotNull, lte } from "drizzle-orm";
import { z } from "zod";
import { carts, paymentAttempts, tenantOrders } from "@/db/schema";
import { withPlatformServiceTransaction, withTenantTransaction, type TenantTransaction } from "@/db/tenant-transaction";
import { OrderRepository } from "@/features/orders/infrastructure/order.repository";
import { OrderConflictError } from "@/features/orders/application/order-errors";
import { PrintJobService } from "@/features/printing/application/print-job.service";
import { PublicTenantService } from "@/features/tenancy/application/public-tenant.service";
import { appendAuditEvent } from "@/lib/audit/audit.service";
import { requireOwner } from "@/lib/authorization/role-guard";
import { appendOutboxEvent } from "@/lib/outbox/outbox.service";
import { createVerifiedTenantContext, type TenantContext } from "@/lib/tenant-context/types";
import { DEBIN_SECONDS, DebinConflict, type DebinState } from "../domain/debin";
import { BindDebinClient, DebinRejected, type DebinResult } from "../infrastructure/debin.client";
import { configureDebin, debinAccount, debinFilter, openTarget, readDebinSettings, sealTarget } from "../infrastructure/debin.repository";

type Attempt = typeof paymentAttempts.$inferSelect;
const pollMs = 5000;

export const debinCommand = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("status") }),
  z.strictObject({ action: z.literal("cancel") }),
  z.strictObject({ action: z.literal("identify"),
    alias: z.string().trim().toLowerCase().regex(/^(?!\d+$)[a-z0-9.-]{6,20}$/),
    document: z.string().trim().regex(/^(?:\d{7,8}|\d{11})$/),
  }),
  z.strictObject({ action: z.literal("confirm"), confirmationId: z.uuid() }),
]);

function contextFor(tenantId: string, correlationId: string = randomUUID()) {
  return createVerifiedTenantContext({ tenantId, correlationId, source: "background",
    actor: { kind: "service", serviceId: "payment:debin" } });
}

export async function debinSettings(context: TenantContext, input?: unknown) {
  requireOwner(context);
  const change = input === undefined ? null : z.strictObject({ enabled: z.boolean() }).parse(input);
  return withTenantTransaction(context, async tx => {
    if (change) {
      await configureDebin(tx, context.tenantId, change.enabled);
      await appendAuditEvent(tx, context, {
        action: change.enabled ? "debin.enable" : "debin.disable", resourceType: "integration_account",
        resourceId: context.tenantId, outcome: "allowed", metadata: {},
      });
    }
    return readDebinSettings(tx, context.tenantId);
  });
}

export async function debinAvailable(slug: string, correlationId: string) {
  const tenant = await new PublicTenantService().resolve(slug);
  if (tenant.currency !== "ARS" || tenant.preset === "express_retail") return false;
  return withTenantTransaction(contextFor(tenant.id, correlationId), async tx =>
    !!(await debinAccount(tx, tenant.id)));
}

async function locked(tx: TenantTransaction, context: TenantContext, id: string) {
  const [row] = await tx.select().from(paymentAttempts)
    .where(debinFilter(context.tenantId, id)).for("update");
  return row;
}

async function finish(tx: TenantTransaction, row: Attempt, result: "failed" | "expired" | "review" | "completed") {
  const debin = { ...row.debin!, confirmationId: undefined, target: undefined };
  const status = result === "completed" ? "approved" : result === "review" ? "verification_required" : "failed";
  await tx.update(paymentAttempts).set({
    status, debin, debinNextCheckAt: null, processedAt: new Date(), updatedAt: new Date(),
    failureCode: status === "approved" ? null : "debin_" + result,
  }).where(debinFilter(row.tenantId, row.id));
  if (status === "failed") {
    await tx.update(carts).set({ status: "validated", updatedAt: new Date() })
      .where(and(eq(carts.tenantId, row.tenantId), eq(carts.id, row.cartId), eq(carts.status, "checkout_started")));
  }
}

async function settle(context: TenantContext, id: string, result: DebinResult, externalId: string) {
  return withTenantTransaction(context, async tx => {
    const row = await locked(tx, context, id);
    if (!row?.debin || row.status !== "pending" || row.providerPaymentId !== externalId) return;
    if (result === "pending") {
      if (Date.now() > row.debinExpiresAt!.getTime() + 3600000) return finish(tx, row, "review");
      await tx.update(paymentAttempts).set({ debinNextCheckAt: new Date(Date.now() + pollMs) })
        .where(debinFilter(context.tenantId, id));
      return;
    }
    if (result !== "completed") return finish(tx, row, result);
    const orders = new OrderRepository(tx, context);
    const cart = await orders.loadCart(row.cartId);
    if (!cart || cart.status !== "checkout_started" || cart.version !== row.debin.cartVersion ||
        cart.currency !== "ARS" || cart.total !== row.amount || Date.now() > row.debinExpiresAt!.getTime() + 3600000) {
      return finish(tx, row, "review");
    }
    const { order, created } = await orders.createFromCartSnapshot({
      cart, source: "debin_spot", tender: "debin_spot", paymentStatus: "paid",
      paymentAttemptId: row.id, idempotencyKey: "payment-attempt:" + row.id,
      customer: row.customerSnapshot, notes: row.notes ?? undefined, scheduledFor: row.scheduledFor,
      estimatedReadyAt: row.scheduledFor ?? undefined, approvedAt: new Date(),
    });
    if (!created || !order) throw new OrderConflictError("Order already claimed");
    await finish(tx, row, "completed");
    await appendAuditEvent(tx, context, {
      action: "order.create_paid", resourceType: "order", resourceId: order.id,
      outcome: "allowed", metadata: { paymentAttemptId: row.id, method: "debin_spot" },
    });
    await appendOutboxEvent(tx, context, {
      aggregateType: "order", aggregateId: order.id, eventType: "order.created",
      payload: { orderId: order.id, paymentAttemptId: row.id },
    });
    await new PrintJobService().enqueueOrderTicketInTransaction(tx, context, order);
  });
}

async function sync(context: TenantContext, id: string) {
  const { tenantId } = context;
  const claim = await withTenantTransaction(context, async tx => {
    const row = await locked(tx, context, id);
    if (!row?.debin || !row.debinNextCheckAt || row.debinNextCheckAt.getTime() > Date.now()) return;
    if (row.status === "initiated") {
      await finish(tx, row, "expired");
      return;
    }
    if (!row.debin.target || (row.status !== "processing" && row.status !== "pending")) return;
    const account = await debinAccount(tx, tenantId, row.integrationAccountId);
    const overdue = Date.now() - row.debinExpiresAt!.getTime();
    if (!account || overdue > 3600000 || (!row.providerPaymentId && (overdue >= 0 || row.debin.cancelRequested))) {
      await finish(tx, row, "review");
      return;
    }
    await tx.update(paymentAttempts).set({
      debinNextCheckAt: new Date(Date.now() + 30000),
      ...(!row.debin.dispatched ? { debin: { ...row.debin, dispatched: true } } : {}),
    })
      .where(debinFilter(tenantId, id));
    return { row, debin: row.debin, seller: account.seller, buyerCbu: openTarget(tenantId, id, row.debin.target) };
  });
  if (!claim) return;
  const { row, debin, seller, buyerCbu } = claim;
  const bank = new BindDebinClient(seller);
  if (!row.providerPaymentId) {
    try {
      const paymentId = await bank.create(debin.originId, buyerCbu, row.amount);
      await withTenantTransaction(context, async tx => {
        const current = await locked(tx, context, id);
        if (current?.status !== "processing") return;
        await tx.update(paymentAttempts).set({
          providerPaymentId: paymentId, status: "pending", updatedAt: new Date(), debinNextCheckAt: new Date(),
        }).where(debinFilter(tenantId, id));
      });
    } catch (error) {
      const dbError = error as { code?: string; cause?: { code?: string } };
      const rejected = error instanceof DebinRejected;
      if (!rejected && (dbError.cause?.code ?? dbError.code) !== "23505") throw error;
      await withTenantTransaction(context, async tx => {
        const current = await locked(tx, context, id);
        if (current?.status === "processing") {
          await finish(tx, current, rejected && !debin.dispatched ? "failed" : "review");
        }
      });
    }
    return;
  }
  const result = await bank.check({
    id: row.providerPaymentId, originId: debin.originId, amount: row.amount, buyerCbu,
  }, !!debin.cancelRequested);
  try {
    await settle(context, id, result, row.providerPaymentId);
  } catch (error) {
    if (!(error instanceof OrderConflictError)) throw error;
    await settle(context, id, "review", row.providerPaymentId);
  }
}

export async function checkDebin(context: TenantContext, id: string, cancel = false) {
  if (cancel) {
    await withTenantTransaction(context, async tx => {
      const row = await locked(tx, context, id);
      if (!row?.debin) throw new DebinConflict();
      if (row.status === "initiated") return finish(tx, row, "failed");
      if (row.status === "processing" || row.status === "pending") {
        await tx.update(paymentAttempts).set({
          debin: { ...row.debin, cancelRequested: true },
          ...(row.status === "pending" && !row.debin.cancelRequested ? { debinNextCheckAt: new Date() } : {}),
        }).where(debinFilter(context.tenantId, id));
      }
    });
  }
  await sync(context, id);
}

async function publicState(context: TenantContext, id: string): Promise<DebinState | null> {
  return withTenantTransaction(context, async tx => {
    const [row] = await tx.select().from(paymentAttempts).where(debinFilter(context.tenantId, id));
    if (!row?.debin || !row.debinExpiresAt) return null;
    const base = { amount: row.amount, channel: row.debin.channel, merchant: row.debin.merchant,
      expiresAt: row.debinExpiresAt.toISOString() };
    if (row.status === "approved") {
      if (base.channel === "kiosk") return { ...base, status: "approved" };
      const [order] = await tx.select({ orderId: tenantOrders.id, pickupPin: tenantOrders.pickupPin })
        .from(tenantOrders).where(and(eq(tenantOrders.tenantId, context.tenantId),
          eq(tenantOrders.paymentAttemptId, id), eq(tenantOrders.paymentStatus, "paid"),
          eq(tenantOrders.tender, "debin_spot")));
      if (!order?.pickupPin) return { ...base, status: "verification_required" };
      return { ...base, status: "approved", orderId: order.orderId, pickupPin: order.pickupPin, tenantId: context.tenantId };
    }
    if (row.status === "initiated") return { ...base, status: "ready" };
    if (row.status === "processing" || row.status === "pending") return { ...base, status: "pending" };
    if (row.status === "failed") return { ...base, status: row.failureCode === "debin_expired" ? "expired" : "failed" };
    return { ...base, status: "verification_required" };
  });
}

export async function handleDebin(slug: string, id: string, input: unknown, correlationId: string) {
  const command = debinCommand.parse(input);
  const tenant = await new PublicTenantService().resolve(slug);
  const context = contextFor(tenant.id, correlationId);
  if (command.action === "identify") {
    const prepared = await withTenantTransaction(context, async tx => {
      const row = await locked(tx, context, id);
      if (!row?.debin) return null;
      const config = await debinAccount(tx, tenant.id);
      if (!config || config.id !== row.integrationAccountId || row.status !== "initiated" ||
          row.debin.attempts >= 4 || row.debinExpiresAt! <= new Date()) throw new DebinConflict();
      const attempts = row.debin.attempts + 1;
      await tx.update(paymentAttempts).set({
        debin: { ...row.debin, attempts, confirmationId: undefined, target: undefined },
      }).where(debinFilter(tenant.id, id));
      return { attempts, seller: config.seller };
    });
    if (!prepared) return null;
    const account = await new BindDebinClient(prepared.seller).identify(command.alias, command.document);
    const confirmationId = randomUUID();
    await withTenantTransaction(context, async tx => {
      const row = await locked(tx, context, id);
      if (row?.status !== "initiated" || row.debin?.attempts !== prepared.attempts || row.debinExpiresAt! <= new Date()) {
        throw new DebinConflict();
      }
      await tx.update(paymentAttempts).set({
        debin: { ...row.debin, confirmationId, target: sealTarget(tenant.id, id, account.cbu) },
      }).where(debinFilter(tenant.id, id));
    });
    return { account, confirmationId };
  }
  if (command.action === "confirm") {
    await withTenantTransaction(context, async tx => {
      const row = await locked(tx, context, id);
      if (!row?.debin) return;
      if (row.status !== "initiated") return;
      if (!row.debin.target || row.debin.confirmationId !== command.confirmationId ||
          row.debinExpiresAt! <= new Date() || (await debinAccount(tx, tenant.id))?.id !== row.integrationAccountId) {
        throw new DebinConflict();
      }
      const expiresAt = new Date(Date.now() + DEBIN_SECONDS * 1000);
      await tx.update(paymentAttempts).set({
        debin: { ...row.debin, confirmationId: undefined }, status: "processing",
        debinNextCheckAt: new Date(), debinExpiresAt: expiresAt, updatedAt: new Date(),
      }).where(debinFilter(tenant.id, id));
    });
  }
  if (command.action === "cancel" && !(await publicState(context, id))) return null;
  await checkDebin(context, id, command.action === "cancel");
  return publicState(context, id);
}

export async function scanDebins(limit = 50) {
  const rows = await withPlatformServiceTransaction({
    serviceId: "payment:reconciliation-scanner", correlationId: randomUUID(),
  }, tx => tx.select({ id: paymentAttempts.id, tenantId: paymentAttempts.tenantId })
    .from(paymentAttempts).where(and(isNotNull(paymentAttempts.debin),
      lte(paymentAttempts.debinNextCheckAt, new Date())))
    .orderBy(asc(paymentAttempts.debinNextCheckAt)).limit(limit));
  let failures = 0;
  for (let offset = 0; offset < rows.length; offset += 5) {
    const results = await Promise.allSettled(rows.slice(offset, offset + 5).map(row =>
      sync(contextFor(row.tenantId), row.id)));
    failures += results.filter(result => result.status === "rejected").length;
  }
  return { scanned: rows.length, failures };
}
