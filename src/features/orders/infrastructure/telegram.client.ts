import "server-only";

import { z } from "zod";
import { backofficePath } from "@/features/tenancy/web/backoffice-path";
import { RetryAfterError } from "@/lib/http/retry-after-error";

const rateLimit = z.object({
  parameters: z.object({ retry_after: z.int().positive().max(86_400) }),
});
const requestFailed = "Telegram request failed.";

export function telegramBotConfig() {
  const username = process.env.KOMANDA_TELEGRAM_BOT_USERNAME?.trim().replace(/^@/, "");
  const secret = process.env.KOMANDA_TELEGRAM_WEBHOOK_SECRET?.trim();
  if (!username || !/^[a-z0-9_]{5,32}$/i.test(username) ||
    !secret || !/^[a-zA-Z0-9_-]{32,256}$/.test(secret)) return null;
  return { username, secret };
}

export function telegramSenderEnabled() {
  return Boolean(process.env.KOMANDA_TELEGRAM_BOT_TOKEN?.trim());
}

function publicLink(path: string) {
  const base = process.env.KOMANDA_PUBLIC_BASE_URL?.trim();
  if (!base || !URL.canParse(base)) return undefined;
  const url = new URL(base);
  if (url.protocol !== "https:" || url.username || url.password) return undefined;
  return new URL(path, url.origin).href;
}

async function telegramRequest<T>(
  method: "getMe" | "setWebhook" | "sendMessage",
  body: Record<string, unknown>,
  result: z.ZodType<T>,
): Promise<T> {
  const token = process.env.KOMANDA_TELEGRAM_BOT_TOKEN?.trim();
  if (!token) throw new Error("Telegram is not configured.");
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(5_000),
    });
    if (response.status === 429) {
      const limit = rateLimit.parse(await response.json());
      throw new RetryAfterError(requestFailed, limit.parameters.retry_after);
    }
    if (!response.ok) throw new Error();
    const data = z.object({ ok: z.literal(true), result }).parse(await response.json());
    return data.result;
  } catch (error) {
    // The URL includes the token. Never propagate transport or provider details.
    if (error instanceof RetryAfterError) throw error;
    throw new Error(requestFailed);
  }
}

export async function registerTelegramWebhook() {
  const bot = telegramBotConfig();
  if (!bot) throw new Error("Telegram configuration is incomplete.");
  const url = publicLink("/api/v1/integrations/telegram/webhook");
  if (!url) throw new Error("Telegram requires a public HTTPS origin.");
  const me = await telegramRequest("getMe", {}, z.object({ username: z.string() }));
  if (me.username.toLowerCase() !== bot.username.toLowerCase()) {
    throw new Error("Telegram username does not match the bot.");
  }
  await telegramRequest("setWebhook", {
    url,
    secret_token: bot.secret,
    allowed_updates: ["message"],
  }, z.literal(true));
}

export async function sendTelegramCashTest(chatId: string, business: string) {
  await telegramRequest("sendMessage", {
    chat_id: chatId,
    text: `🔔 Aviso de prueba de ${business.replace(/\s+/g, " ").trim().slice(0, 120)}\n\nLos avisos de cobros en efectivo llegan a este chat. No hay nada que cobrar.`,
    link_preview_options: { is_disabled: true },
    protect_content: true,
  }, z.object({ message_id: z.number().int() }));
}

export async function sendOwnerCashPendingTelegram(input: {
  chatId: string;
  tenantSlug: string;
  business: string;
  purchaseNumber: string;
  amount: string;
  items: string;
}) {
  const url = publicLink(`${backofficePath(input.tenantSlug)}/orders`);
  const text = [
    "Efectivo pendiente de cobro",
    `${input.business.replace(/\s+/g, " ").slice(0, 120)} · Pedido #${input.purchaseNumber}`,
    `Total a cobrar: ${input.amount}`,
    "",
    input.items.slice(0, 1000),
    "",
    "Confirmá el cobro en caja cuando recibas el dinero.",
  ].join("\n");
  await telegramRequest("sendMessage", {
    chat_id: input.chatId,
    text,
    reply_markup: url ? { inline_keyboard: [[{ text: "Abrir Ventas / Kiosk", url }]] } : undefined,
    link_preview_options: { is_disabled: true },
    protect_content: true,
  }, z.object({ message_id: z.number().int() }));
}
