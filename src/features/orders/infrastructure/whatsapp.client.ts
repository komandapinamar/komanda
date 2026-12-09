import "server-only";
import { SendWhatsAppMessageCommand, SocialMessagingClient } from "@aws-sdk/client-socialmessaging";

const client = new SocialMessagingClient({ region: "us-east-1", maxAttempts: 1 });

async function sendTemplate(phone: string, name: string | undefined, values: string[]) {
  const sender = process.env.AWS_WHATSAPP_PHONE_NUMBER_ID;
  const version = process.env.WHATSAPP_META_API_VERSION;
  if (!sender || !version || !name) throw new Error("WhatsApp is not configured.");
  const result = await client.send(new SendWhatsAppMessageCommand({
    originationPhoneNumberId: sender,
    metaApiVersion: version,
    message: Buffer.from(JSON.stringify({
      messaging_product: "whatsapp",
      to: phone,
      type: "template",
      template: {
        name,
        language: { code: "es_AR" },
        components: [{ type: "body", parameters: values.map(text => ({ type: "text", text })) }],
      },
    })),
  }), { abortSignal: AbortSignal.timeout(10_000) });
  if (!result.messageId) throw new Error("Missing WhatsApp submission ID.");
}

export function sendReadyWhatsApp(phone: string, purchaseNumber: string) {
  return sendTemplate(phone, process.env.KOMANDA_WHATSAPP_READY_TEMPLATE, [purchaseNumber]);
}

export function sendOwnerCashPendingWhatsApp(input: {
  phone: string; business: string; purchaseNumber: string; amount: string; items: string;
}) {
  return sendTemplate(input.phone, process.env.KOMANDA_WHATSAPP_OWNER_CASH_TEMPLATE,
    [input.business, input.purchaseNumber, input.amount, input.items]);
}
