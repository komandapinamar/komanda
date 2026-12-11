import "server-only";
import { SendWhatsAppMessageCommand, SocialMessagingClient } from "@aws-sdk/client-socialmessaging";

const client = new SocialMessagingClient({ region: "us-east-1", maxAttempts: 1 });

const templates = {
  order_ready: "KOMANDA_WHATSAPP_READY_TEMPLATE",
  owner_cash_pending: "KOMANDA_WHATSAPP_OWNER_CASH_TEMPLATE",
} as const;
type NotificationKind = keyof typeof templates;

function getTransport() {
  const provider = process.env.KOMANDA_WHATSAPP_PROVIDER || "aws";
  if (provider === "aws" || provider === "off") return { provider } as const;
  if (provider !== "cloud_run") throw new Error("Invalid WhatsApp provider.");

  const url = process.env.KOMANDA_WHATSAPP_RELAY_URL ?? "";
  const token = process.env.KOMANDA_WHATSAPP_RELAY_TOKEN ?? "";
  if (!/^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.run\.app\/?$/.test(url) || !/^[a-f0-9]{64}$/.test(token)) {
    throw new Error("WhatsApp Cloud Run relay is not configured.");
  }
  return { provider, endpoint: new URL("/v1/messages", url), token } as const;
}

export function getEnabledWhatsAppNotifications() {
  const { provider } = getTransport();
  if (provider === "cloud_run") return { ready: true, ownerCash: true };
  const awsConfigured = provider === "aws" && !!process.env.AWS_WHATSAPP_PHONE_NUMBER_ID &&
    !!process.env.WHATSAPP_META_API_VERSION;
  return {
    ready: awsConfigured && !!process.env[templates.order_ready],
    ownerCash: awsConfigured && !!process.env[templates.owner_cash_pending],
  };
}

async function sendTemplate(kind: NotificationKind, phone: string, values: string[]) {
  const transport = getTransport();
  if (transport.provider === "off") throw new Error("WhatsApp is disabled.");
  if (transport.provider === "cloud_run") {
    const response = await fetch(transport.endpoint, {
      method: "POST",
      redirect: "error",
      headers: { authorization: `Bearer ${transport.token}`, "content-type": "application/json" },
      body: JSON.stringify({ kind, phone, values }),
      signal: AbortSignal.timeout(30_000),
    });
    if (response.status !== 204) {
      await response.body?.cancel();
      throw new Error("WhatsApp relay rejected the request.");
    }
    return;
  }

  const name = process.env[templates[kind]];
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
  return sendTemplate("order_ready", phone, [purchaseNumber]);
}

export function sendOwnerCashPendingWhatsApp(input: {
  phone: string; business: string; purchaseNumber: string; amount: string; items: string;
}) {
  return sendTemplate("owner_cash_pending", input.phone,
    [input.business, input.purchaseNumber, input.amount, input.items]);
}
