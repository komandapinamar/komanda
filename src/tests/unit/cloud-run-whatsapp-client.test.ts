import { beforeEach, expect, it, vi } from "vitest";
import { isWhatsAppEnabled, sendOwnerCashPendingWhatsApp, sendReadyWhatsApp } from "@/features/orders/infrastructure/whatsapp.client";

const token = "a".repeat(64);
const phone = "5491100000000";

beforeEach(() => {
  vi.stubEnv("KOMANDA_WHATSAPP_PROVIDER", undefined);
  vi.stubEnv("KOMANDA_WHATSAPP_RELAY_URL", "https://komanda-test.run.app/");
  vi.stubEnv("KOMANDA_WHATSAPP_RELAY_TOKEN", token);
});

it("uses Cloud Run by default and submits only the required fields for both notifications", async () => {
  const send = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", send);

  expect(isWhatsAppEnabled()).toBe(true);
  await sendReadyWhatsApp(phone, "123");
  await sendOwnerCashPendingWhatsApp({ phone, business: "Local", purchaseNumber: "123", amount: "100 ARS", items: "Pizza" });

  const payloads = send.mock.calls.map(([url, init]) => {
    expect(String(url)).toBe("https://komanda-test.run.app/v1/messages");
    expect(init).toMatchObject({ method: "POST", redirect: "error", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" } });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    return JSON.parse(String(init?.body));
  });
  expect(payloads).toEqual([
    { kind: "order_ready", phone, values: ["123"] },
    { kind: "owner_cash_pending", phone, values: ["Local", "123", "100 ARS", "Pizza"] },
  ]);
});

it("rejects non-204 responses so the existing outbox can retry", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("private error", { status: 502 })));
  await expect(sendReadyWhatsApp(phone, "123")).rejects.toThrow("WhatsApp relay rejected the request.");
});

it("does not send credentials to a non-Cloud Run host", async () => {
  vi.stubEnv("KOMANDA_WHATSAPP_RELAY_URL", "https://komanda-test.run.app.example.com");
  const send = vi.fn();
  vi.stubGlobal("fetch", send);
  expect(() => isWhatsAppEnabled()).toThrow("not configured");
  await expect(sendReadyWhatsApp(phone, "123")).rejects.toThrow("not configured");
  expect(send).not.toHaveBeenCalled();
});

it("allows explicitly pausing a configured relay", async () => {
  vi.stubEnv("KOMANDA_WHATSAPP_PROVIDER", "off");
  expect(isWhatsAppEnabled()).toBe(false);
  await expect(sendReadyWhatsApp(phone, "123")).rejects.toThrow("disabled");
});

it("leaves the shared outbox running when no relay is provisioned", async () => {
  vi.stubEnv("KOMANDA_WHATSAPP_RELAY_URL", undefined);
  vi.stubEnv("KOMANDA_WHATSAPP_RELAY_TOKEN", undefined);
  expect(isWhatsAppEnabled()).toBe(false);
  vi.stubEnv("KOMANDA_WHATSAPP_PROVIDER", "cloud_run");
  expect(() => isWhatsAppEnabled()).toThrow("not configured");
});
