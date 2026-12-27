import { beforeEach, describe, expect, it, vi } from "vitest";
import { describeConfiguration } from "@/lib/config";
import { registerTelegramWebhook, sendOwnerCashOrderTelegram } from "@/features/orders/infrastructure/telegram.client";

const message = {
  chatId: "4294967297", tenantSlug: "mercado-sur", business: "Mercado\nSur", purchaseNumber: "42", amount: "1250.00 ARS",
  items: "2 × Yerba <premium>",
};
const post = vi.fn();

describe("Telegram Bot API", () => {
  beforeEach(() => {
    post.mockReset();
    vi.stubGlobal("fetch", post);
    vi.stubEnv("KOMANDA_TELEGRAM_BOT_TOKEN", "stub-token");
    vi.stubEnv("KOMANDA_TELEGRAM_BOT_USERNAME", "@tienda_bot");
    vi.stubEnv("KOMANDA_TELEGRAM_WEBHOOK_SECRET", "x".repeat(40));
    vi.stubEnv("KOMANDA_PUBLIC_BASE_URL", "https://komanda.example");
  });

  it("registers secrets and verifies bot ownership before assigning the private webhook", async () => {
    const { variables } = describeConfiguration();
    for (const name of ["KOMANDA_TELEGRAM_BOT_TOKEN", "KOMANDA_TELEGRAM_WEBHOOK_SECRET"]) {
      expect(variables).toContainEqual(expect.objectContaining({ name, secret: true }));
    }
    post.mockResolvedValueOnce(Response.json({ ok: true, result: { username: "Tienda_Bot" } }))
      .mockResolvedValueOnce(Response.json({ ok: true, result: true }));
    await registerTelegramWebhook();
    expect(post.mock.calls[0][0]).toMatch(/\/getMe$/);
    expect(post.mock.calls[1][0]).toMatch(/\/setWebhook$/);
    expect(JSON.parse(post.mock.calls[1][1].body)).toEqual({
      url: "https://komanda.example/api/v1/integrations/telegram/webhook",
      secret_token: "x".repeat(40),
      allowed_updates: ["message"],
    });
  });

  it("refuses an insecure origin or a bot that differs from the displayed username", async () => {
    vi.stubEnv("KOMANDA_PUBLIC_BASE_URL", "http://local.test");
    await expect(registerTelegramWebhook()).rejects.toThrow("HTTPS");
    expect(post).not.toHaveBeenCalled();
    vi.stubEnv("KOMANDA_PUBLIC_BASE_URL", "https://komanda.example");
    post.mockResolvedValueOnce(Response.json({ ok: true, result: { username: "different_bot" } }));
    await expect(registerTelegramWebhook()).rejects.toThrow("does not match");
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("submits a new cash order notice to one chat without enabling markup or previews", async () => {
    post.mockResolvedValueOnce(Response.json({ ok: true, result: { message_id: 4 } }));
    await sendOwnerCashOrderTelegram(message);
    const [url, options] = post.mock.calls[0];
    expect(url).toMatch(/^https:\/\/api\.telegram\.org\/bot[^/]+\/sendMessage$/);
    expect(options).toMatchObject({ method: "POST", redirect: "error" });
    const body = JSON.parse(options.body);
    expect(body).toEqual({
      chat_id: message.chatId,
      text: expect.stringContaining("🔔 Nuevo pedido en efectivo"),
      reply_markup: { inline_keyboard: [[{
        text: "Abrir Ventas / Kiosk", url: "https://komanda.example/admin/businesses/mercado-sur/orders",
      }]] },
      link_preview_options: { is_disabled: true },
      protect_content: true,
    });
    expect(body.text).toContain("Mercado Sur · Pedido #42");
    expect(body.text).toContain(`Total: ${message.amount}`);
    expect(body.text).toContain("Entrega de efectivo en caja.");
    expect(body.text).not.toMatch(/pendiente|confirmá|a cobrar/i);
    expect(body.text).toContain(message.items);
  });

  it("preserves the delay requested by Telegram without leaking the rate limit response", async () => {
    post.mockResolvedValueOnce(Response.json({
      ok: false, description: "private", parameters: { retry_after: 60 },
    }, { status: 429 }));
    await expect(sendOwnerCashOrderTelegram(message)).rejects.toMatchObject({
      message: "Telegram request failed.", retryAfterSeconds: 60,
    });
  });

  it("rejects unconfirmed responses and sanitizes provider and transport errors", async () => {
    post.mockRejectedValueOnce(new Error("stub-token and private chat details"))
      .mockResolvedValueOnce(Response.json({ ok: false, description: "stub-token" }))
      .mockResolvedValueOnce(Response.json({ ok: true, result: {} }))
      .mockResolvedValueOnce(new Response("stub-token", { status: 403 }))
      .mockResolvedValueOnce(Response.json({ parameters: { retry_after: -1 } }, { status: 429 }));
    for (let i = 0; i < 5; i++) {
      await expect(sendOwnerCashOrderTelegram(message)).rejects.toThrow(/^Telegram request failed\.$/);
    }
    vi.stubEnv("KOMANDA_TELEGRAM_BOT_TOKEN", "");
    await expect(sendOwnerCashOrderTelegram(message)).rejects.toThrow("not configured");
    expect(post).toHaveBeenCalledTimes(5);
  });
});
