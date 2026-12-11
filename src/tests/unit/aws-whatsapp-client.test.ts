import { afterEach, expect, it, vi } from "vitest";
import { SocialMessagingClient } from "@aws-sdk/client-socialmessaging";
import { getEnabledWhatsAppNotifications, sendOwnerCashPendingWhatsApp, sendReadyWhatsApp } from "@/features/orders/infrastructure/whatsapp.client";

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

it("submits both approved templates through the AWS sender with their original parameter order", async () => {
  vi.stubEnv("KOMANDA_WHATSAPP_PROVIDER", undefined);
  vi.stubEnv("AWS_WHATSAPP_PHONE_NUMBER_ID", "phone-number-id-test");
  vi.stubEnv("WHATSAPP_META_API_VERSION", "v23.0");
  vi.stubEnv("KOMANDA_WHATSAPP_READY_TEMPLATE", "ready");
  vi.stubEnv("KOMANDA_WHATSAPP_OWNER_CASH_TEMPLATE", "cash");
  expect(getEnabledWhatsAppNotifications()).toEqual({ ready: true, ownerCash: true });
  const send = vi.spyOn(SocialMessagingClient.prototype, "send").mockImplementation(async () => ({ messageId: "submitted" }));
  await sendReadyWhatsApp("5491100000000", "123");
  await sendOwnerCashPendingWhatsApp({ phone: "5491100000000", business: "Local", purchaseNumber: "123", amount: "100 ARS", items: "Pizza" });
  const payloads = send.mock.calls.map(([command]) => {
    const input = command.input as { originationPhoneNumberId: string; message: Uint8Array };
    expect(input.originationPhoneNumberId).toBe("phone-number-id-test");
    return JSON.parse(Buffer.from(input.message).toString()).template;
  });
  expect(payloads.map(p => p.name)).toEqual(["ready", "cash"]);
  expect(payloads.map(p => p.components[0].parameters.map((v: { text: string }) => v.text))).toEqual([
    ["123"], ["Local", "123", "100 ARS", "Pizza"],
  ]);
});
