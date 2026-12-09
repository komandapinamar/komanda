import { describe, expect, it } from "vitest";
import { normalizeWhatsAppRecipient } from "@/features/orders/domain/whatsapp-consent";
import { createCashOrderSchema } from "@/features/orders/domain/cash-order.schemas";

describe("optional ready-order WhatsApp notifications", () => {
  it("normalizes Argentine mobile numbers and rejects incomplete numbers", () => {
    expect(normalizeWhatsAppRecipient("11 2345-6789")).toBe("5491123456789");
    expect(normalizeWhatsAppRecipient("+54 9 11 2345-6789")).toBe("5491123456789");
    expect(normalizeWhatsAppRecipient("011 15 2345-6789")).toBe("5491123456789");
    expect(normalizeWhatsAppRecipient("12345")).toBeNull();
  });

  it("accepts checkout without a phone when not opted in; validates opt-in phone", () => {
    expect(createCashOrderSchema.safeParse({ customer: { name: "Ana" } }).success).toBe(true);
    expect(createCashOrderSchema.safeParse({ customer: { name: "Ana", whatsappReadyOptIn: true } }).success).toBe(false);
    expect(createCashOrderSchema.safeParse({ customer: { name: "Ana", phone: "11 2345 6789", whatsappReadyOptIn: true } }).success).toBe(true);
  });

});
