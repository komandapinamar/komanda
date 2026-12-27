import "server-only";

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq, gt, gte, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { outboxEvents, tenants, tenantSettings } from "@/db/schema";
import { withTenantIdTransaction, withTenantTransaction } from "@/db/tenant-transaction";
import { telegramBotConfig } from "@/features/orders/infrastructure/telegram.client";
import { requireOwnerOrAdmin } from "@/lib/authorization/role-guard";
import { OUTBOX_EVENT_TYPES } from "@/lib/outbox/outbox-event-types";
import { appendOutboxEvent } from "@/lib/outbox/outbox.service";
import type { TenantContext } from "@/lib/tenant-context/types";
import { TenantSettingsConflictError, TenantSettingsNotFoundError } from "./tenant-settings.service";

export class TelegramUnavailableError extends Error {}
export class TelegramTestRateLimitError extends Error {}

const privateMessage = z.object({
  message: z.object({
    chat: z.object({ type: z.literal("private"), id: z.int().positive() }),
    from: z.object({ is_bot: z.literal(false), id: z.int().positive() }),
    text: z.string(),
    forward_origin: z.never().optional(),
  }),
});

function digest(code: string) {
  return createHash("sha256").update(code).digest("hex");
}

export function validTelegramWebhookSecret(supplied: string | null) {
  const expected = telegramBotConfig()?.secret;
  if (!expected || !supplied) return false;
  const candidate = Buffer.from(supplied);
  return candidate.length === expected.length && timingSafeEqual(candidate, Buffer.from(expected));
}

function activeExpress(tenantId: string) {
  return and(
    eq(tenants.id, tenantId),
    eq(tenants.preset, "express_retail"),
    ne(tenants.status, "suspended"),
  );
}

export async function changeTelegramLink(context: TenantContext, version: number, action: "link" | "unlink") {
  requireOwnerOrAdmin(context);
  return withTenantTransaction(context, async (tx) => {
    const [tenant] = await tx.select({ id: tenants.id }).from(tenants)
      .where(activeExpress(context.tenantId)).limit(1);
    if (!tenant) throw new TenantSettingsNotFoundError();

    const bot = telegramBotConfig();
    if (action === "link" && !bot) throw new TelegramUnavailableError();

    // 32 hex characters + a separator + 144 bits of randomness fit the 64-character /start limit.
    const code = action === "link" ? `${tenant.id.replaceAll("-", "")}_${randomBytes(18).toString("base64url")}` : null;
    const [updated] = await tx.update(tenantSettings).set({
      ownerCashAlertTelegramChatId: null,
      ownerCashAlertTelegramLinkedAt: null,
      telegramLinkDigest: code ? digest(code) : null,
      telegramLinkExpiresAt: code ? sql`now() + interval '10 minutes'` : null,
      version: sql`${tenantSettings.version} + 1`,
      updatedAt: sql`now()`,
    }).where(and(
      eq(tenantSettings.tenantId, tenant.id),
      eq(tenantSettings.version, version),
      code ? isNull(tenantSettings.ownerCashAlertTelegramChatId) : undefined,
    )).returning({ version: tenantSettings.version, expiresAt: tenantSettings.telegramLinkExpiresAt });
    if (!updated) throw new TenantSettingsConflictError();

    if (!code || !bot) return { version: updated.version };
    return {
      version: updated.version,
      url: `https://t.me/${bot.username}?start=${code}`,
      expiresAt: updated.expiresAt?.toISOString(),
    };
  });
}

export async function queueTelegramTest(context: TenantContext, version: number) {
  requireOwnerOrAdmin(context);
  const { tenantId } = context;
  return withTenantTransaction(context, async (tx) => {
    // Serialize requests with each other and with link changes for this business.
    const [settings] = await tx.select({
      version: tenantSettings.version,
      linkedAt: tenantSettings.ownerCashAlertTelegramLinkedAt,
    }).from(tenantSettings)
      .innerJoin(tenants, eq(tenants.id, tenantSettings.tenantId))
      .where(activeExpress(tenantId))
      .for("update", { of: tenantSettings });
    if (!settings) throw new TenantSettingsNotFoundError();
    if (settings.version !== version || !settings.linkedAt) throw new TenantSettingsConflictError();
    if (!telegramBotConfig()) throw new TelegramUnavailableError();

    const eventType = OUTBOX_EVENT_TYPES.TELEGRAM_CASH_TEST;
    const [recent] = await tx.select({ id: outboxEvents.id }).from(outboxEvents)
      .where(and(
        eq(outboxEvents.tenantId, tenantId),
        eq(outboxEvents.eventType, eventType),
        gte(outboxEvents.createdAt, settings.linkedAt),
        gt(outboxEvents.createdAt, sql`now() - interval '30 seconds'`),
      )).limit(1);
    if (recent) throw new TelegramTestRateLimitError();
    await appendOutboxEvent(tx, context, { aggregateType: "tenant", aggregateId: tenantId, eventType });
  });
}

export async function consumeTelegramLink(update: unknown) {
  const parsed = privateMessage.safeParse(update);
  if (!parsed.success) return null;
  const { chat, from, text } = parsed.data.message;
  if (chat.id !== from.id) return null;
  const match = /^\/start ([a-f0-9]{32}_[a-zA-Z0-9_-]{24})$/.exec(text);
  if (!match) return null;
  const code = match[1];
  const tenantId = code.slice(0, 32).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");

  // The prefix only selects the RLS scope. The full, single-use digest authorizes the write.
  return withTenantIdTransaction(tenantId, async (tx) => {
    const [linked] = await tx.update(tenantSettings).set({
      ownerCashAlertTelegramChatId: String(chat.id),
      ownerCashAlertTelegramLinkedAt: sql`now()`,
      telegramLinkDigest: null,
      telegramLinkExpiresAt: null,
      version: sql`${tenantSettings.version} + 1`,
      updatedAt: sql`now()`,
    }).from(tenants).where(and(
      eq(tenantSettings.tenantId, tenants.id),
      activeExpress(tenantId),
      eq(tenantSettings.telegramLinkDigest, digest(code)),
      gt(tenantSettings.telegramLinkExpiresAt, sql`now()`),
      isNull(tenantSettings.ownerCashAlertTelegramChatId),
    )).returning({ business: tenants.name });
    return linked ? { chatId: chat.id, business: linked.business } : null;
  });
}
