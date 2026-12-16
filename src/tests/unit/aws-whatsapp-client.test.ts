import { afterEach, expect, it, vi } from "vitest";
import { SocialMessagingClient } from "@aws-sdk/client-socialmessaging";
import { sendReadyWhatsApp } from "@/features/orders/infrastructure/whatsapp.client";

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

it("submits the customer-ready template through AWS independently of cash alerts", async () => {
  vi.stubEnv("AWS_WHATSAPP_PHONE_NUMBER_ID", "phone-number-id-test");
  vi.stubEnv("WHATSAPP_META_API_VERSION", "v23.0");
  vi.stubEnv("KOMANDA_WHATSAPP_READY_TEMPLATE", "ready");
  const send = vi.spyOn(SocialMessagingClient.prototype, "send").mockImplementation(async () => ({ messageId: "submitted" }));
  await sendReadyWhatsApp("5491100000000", "123");
  const payloads = send.mock.calls.map(([command]) => {
    const input = command.input as { originationPhoneNumberId: string; message: Uint8Array };
    expect(input.originationPhoneNumberId).toBe("phone-number-id-test");
    return JSON.parse(Buffer.from(input.message).toString()).template;
  });
  expect(payloads.map(p => p.name)).toEqual(["ready"]);
  expect(payloads.map(p => p.components[0].parameters.map((v: { text: string }) => v.text))).toEqual([
    ["123"],
  ]);
});
