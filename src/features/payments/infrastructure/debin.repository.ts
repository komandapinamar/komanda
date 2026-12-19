import "server-only";
import { randomBytes } from "node:crypto";
import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { carts, integrationAccounts, paymentAttempts } from "@/db/schema";
import type { TenantTransaction } from "@/db/tenant-transaction";
import { decryptSecret, encryptSecret } from "@/lib/encryption/secret-envelope";
import { DEBIN_SECONDS, DebinConflict, type DebinSession } from "../domain/debin";
import { bindSeller, type BindSeller } from "./debin.client";
import { encryptionConfig, IntegrationRepository } from "./integration.repository";

export const debinFilter = (tenantId: string, id: string) => and(
  eq(paymentAttempts.tenantId, tenantId), eq(paymentAttempts.id, id), isNotNull(paymentAttempts.debin),
);

export function sealTarget(tenantId: string, id: string, cbu: string) {
  const secret = encryptSecret(cbu, { ...encryptionConfig(), tenantId, provider: "bind_debin:" + id });
  return [secret.keyVersion, ...[secret.iv, secret.authTag, secret.ciphertext].map(value => value.toString("base64"))].join(".");
}

export function openTarget(tenantId: string, id: string, target: string) {
  const [version, iv, tag, ciphertext] = target.split(".");
  return decryptSecret<string>({
    keyVersion: Number(version), algorithm: "aes-256-gcm", iv: Buffer.from(iv, "base64"),
    authTag: Buffer.from(tag, "base64"), ciphertext: Buffer.from(ciphertext, "base64"),
  }, { tenantId, provider: "bind_debin:" + id, key: encryptionConfig().key });
}

async function account(tx: TenantTransaction, tenantId: string, lock = false) {
  const query = tx.select().from(integrationAccounts).where(and(
    eq(integrationAccounts.tenantId, tenantId), eq(integrationAccounts.provider, "bind_debin"),
  )).limit(1);
  const [row] = await (lock ? query.for("update") : query);
  return row;
}

function sellerIdentity(seller: BindSeller) {
  return [seller.api, seller.bankId, seller.accountId, seller.viewId, seller.sellerCbu, seller.sellerCuit].join("|");
}

export async function debinAccount(tx: TenantTransaction, tenantId: string, existingId?: string) {
  const seller = bindSeller(tenantId);
  if (!seller) return null;
  const row = await account(tx, tenantId, true);
  if (!row || row.providerAccountId !== seller.sellerCbu) return null;
  if (existingId ? row.id !== existingId :
      row.status !== "active" || !(await new IntegrationRepository(tx, tenantId).hasOnlinePaymentsEntitlement())) return null;
  const identity = decryptSecret<string>({
    algorithm: "aes-256-gcm", keyVersion: row.keyVersion,
    ciphertext: row.encryptedPayload, authTag: row.authTag, iv: row.encryptionIv,
  }, { tenantId, provider: row.provider, key: encryptionConfig().key });
  if (identity !== sellerIdentity(seller)) return null;
  return { id: row.id, seller };
}

export async function configureDebin(tx: TenantTransaction, tenantId: string, enabled: boolean) {
  const seller = bindSeller(tenantId);
  const row = await account(tx, tenantId, true);
  if (!enabled) {
    if (row) await tx.update(integrationAccounts).set({ status: "revoked", updatedAt: new Date() })
      .where(and(eq(integrationAccounts.id, row.id), eq(integrationAccounts.tenantId, tenantId)));
    return;
  }
  if (!seller || !(await new IntegrationRepository(tx, tenantId).hasOnlinePaymentsEntitlement())) throw new DebinConflict();
  const [open] = await tx.select({ id: paymentAttempts.id }).from(paymentAttempts).where(and(
    eq(paymentAttempts.tenantId, tenantId), isNotNull(paymentAttempts.debin),
    inArray(paymentAttempts.status, ["initiated", "processing", "pending"]),
  )).limit(1);
  if (open) throw new DebinConflict();
  const sealed = encryptSecret(sellerIdentity(seller), { tenantId, provider: "bind_debin", ...encryptionConfig() });
  const update = {
    providerAccountId: seller.sellerCbu, status: "active" as const,
    encryptedPayload: sealed.ciphertext, encryptionIv: sealed.iv, authTag: sealed.authTag,
    keyVersion: sealed.keyVersion, updatedAt: new Date(),
  };
  if (row) {
    await tx.update(integrationAccounts).set({ ...update, version: sql`${integrationAccounts.version} + 1` })
      .where(and(eq(integrationAccounts.id, row.id), eq(integrationAccounts.tenantId, tenantId)));
  } else {
    const [created] = await tx.insert(integrationAccounts).values({ ...update, tenantId, provider: "bind_debin" })
      .onConflictDoNothing().returning({ id: integrationAccounts.id });
    if (!created) throw new DebinConflict();
  }
}

export async function readDebinSettings(tx: TenantTransaction, tenantId: string) {
  const seller = bindSeller(tenantId);
  const reviews = await tx.select({
    id: paymentAttempts.id, amount: paymentAttempts.amount, createdAt: paymentAttempts.createdAt,
    paymentId: paymentAttempts.providerPaymentId, originId: sql<string>`${paymentAttempts.debin}->>'originId'`,
  }).from(paymentAttempts).where(and(
    eq(paymentAttempts.tenantId, tenantId), isNotNull(paymentAttempts.debin),
    eq(paymentAttempts.status, "verification_required"),
  )).orderBy(desc(paymentAttempts.createdAt)).limit(20);
  return {
    available: !!seller, merchant: seller?.merchant ?? null,
    enabled: !!(await debinAccount(tx, tenantId)), reviews,
  };
}

export async function reserveDebin(tx: TenantTransaction, input: {
  tenantId: string; cart: typeof carts.$inferSelect; customer: Record<string, unknown>;
  notes?: string; scheduledFor: Date | null; idempotencyKey: string; now: Date; channel: "web" | "kiosk";
}): Promise<DebinSession> {
  const { tenantId, cart, now, channel } = input;
  const enabled = await debinAccount(tx, tenantId);
  if (!enabled || cart.tenantId !== tenantId || cart.status !== "validated" || cart.currency !== "ARS" || Number(cart.total) <= 0) {
    throw new DebinConflict();
  }
  const expiresAt = new Date(Math.min(now.getTime() + DEBIN_SECONDS * 1000, cart.expiresAt.getTime()));
  if (expiresAt.getTime() - now.getTime() < 30_000) throw new DebinConflict();
  const [attempt] = await tx.insert(paymentAttempts).values({
    tenantId, cartId: cart.id, integrationAccountId: enabled.id, currency: "ARS", status: "initiated",
    customerSnapshot: input.customer, notes: input.notes, scheduledFor: input.scheduledFor,
    idempotencyKey: input.idempotencyKey, amount: cart.total, createdAt: now,
    debin: { originId: randomBytes(7).toString("hex"), channel, merchant: enabled.seller.merchant,
      cartVersion: cart.version, attempts: 0 },
    debinExpiresAt: expiresAt, debinNextCheckAt: expiresAt,
  }).onConflictDoNothing().returning();
  if (!attempt) throw new DebinConflict();
  const [locked] = await tx.update(carts).set({ status: "checkout_started", updatedAt: now }).where(and(
    eq(carts.tenantId, tenantId), eq(carts.id, cart.id), eq(carts.status, "validated"), eq(carts.version, cart.version),
  )).returning({ id: carts.id });
  if (!locked) throw new DebinConflict();
  return { paymentAttemptId: attempt.id, cartId: cart.id, amount: cart.total,
    currency: "ARS", method: "debin_spot", expiresAt: expiresAt.toISOString() };
}
