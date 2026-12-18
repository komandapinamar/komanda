import "server-only";
import { randomInt } from "node:crypto";
import { and, eq, gt, inArray, isNotNull, or } from "drizzle-orm";
import { carts, integrationAccounts, paymentAttempts } from "@/db/schema";
import type { TenantTransaction } from "@/db/tenant-transaction";
import { centsToMoney, moneyToCents } from "@/features/cart/domain/cart.rules";
import { reserveAmount, type AliasSession } from "../domain/alias-transfer";
import type { MercadoPagoIntegrationAccount } from "./integration.repository";

export class AliasConflict extends Error {}

export function enabledAccount(account: MercadoPagoIntegrationAccount | null, now: Date) {
  const config = account?.aliasConfig;
  if (
    !account ||
    !config ||
    !("verifiedAt" in config) ||
    account.status !== "active" ||
    (account.expiresAt && account.expiresAt <= now)
  )
    return null;
  return config;
}

export async function reserveAliasTransfer(
  tx: TenantTransaction,
  input: {
    tenantId: string;
    accountId: string;
    cart: typeof carts.$inferSelect;
    customer: Record<string, unknown>;
    notes?: string;
    scheduledFor: Date | null;
    idempotencyKey: string;
    now: Date;
    expectedVerifiedAt?: string;
  },
): Promise<AliasSession> {
  const { tenantId, accountId, cart, now } = input;
  // Serialize allocation per receiving account, including cross-cart races.
  const [account] = await tx
    .select()
    .from(integrationAccounts)
    .where(
      and(
        eq(integrationAccounts.tenantId, tenantId),
        eq(integrationAccounts.id, accountId),
        eq(integrationAccounts.provider, "mercadopago"),
      ),
    )
    .for("update");
  const config = enabledAccount(account, now);
  if (
    !config ||
    (input.expectedVerifiedAt && input.expectedVerifiedAt !== config.verifiedAt) ||
    cart.currency !== "ARS" ||
    cart.status !== "validated"
  )
    throw new AliasConflict();
  const reserved = await tx
    .select({ amount: paymentAttempts.amount })
    .from(paymentAttempts)
    .where(
      and(
        eq(paymentAttempts.tenantId, tenantId),
        eq(paymentAttempts.integrationAccountId, accountId),
        isNotNull(paymentAttempts.aliasQuote),
        or(
          inArray(paymentAttempts.status, ["pending", "verification_required"]),
          gt(paymentAttempts.createdAt, new Date(now.getTime() - 30 * 60_000)),
        ),
      ),
    );
  const cents = reserveAmount(
    moneyToCents(cart.total),
    new Set(reserved.map((row) => moneyToCents(row.amount))),
    randomInt(100),
  );
  if (!cents) throw new AliasConflict();
  const expiresAt = new Date(Math.min(now.getTime() + 600_000, cart.expiresAt.getTime()));
  if (expiresAt.getTime() - now.getTime() < 30_000) throw new AliasConflict();
  const [attempt] = await tx
    .insert(paymentAttempts)
    .values({
      tenantId,
      cartId: cart.id,
      integrationAccountId: accountId,
      currency: "ARS",
      status: "pending",
      customerSnapshot: input.customer,
      notes: input.notes,
      scheduledFor: input.scheduledFor,
      idempotencyKey: input.idempotencyKey,
      amount: centsToMoney(cents),
      createdAt: now,
      aliasQuote: {
        ...config,
        sellerId: account.providerAccountId,
        originalAmount: cart.total,
        cartVersion: cart.version,
      },
      aliasExpiresAt: expiresAt,
    })
    .onConflictDoNothing()
    .returning();
  if (!attempt) throw new AliasConflict();
  await tx
    .update(carts)
    .set({ status: "checkout_started", updatedAt: now })
    .where(and(eq(carts.tenantId, tenantId), eq(carts.id, cart.id)));
  return {
    paymentAttemptId: attempt.id,
    cartId: cart.id,
    amount: attempt.amount,
    currency: "ARS",
    expiresAt: expiresAt.toISOString(),
    method: "mp_alias",
  };
}
