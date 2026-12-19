import "server-only";

type NotificationKind = "order_ready" | "owner_cash_pending";

function getTransport() {
  const selectedProvider = process.env.KOMANDA_WHATSAPP_PROVIDER;
  const provider = selectedProvider || "cloud_run";
  if (provider === "off") return null;
  if (provider !== "cloud_run") throw new Error("Invalid WhatsApp provider.");

  const url = process.env.KOMANDA_WHATSAPP_RELAY_URL ?? "";
  const token = process.env.KOMANDA_WHATSAPP_RELAY_TOKEN ?? "";
  // An unprovisioned environment must still be able to run the shared outbox.
  if (!selectedProvider && !url && !token) return null;
  if (!/^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.run\.app\/?$/.test(url) || !/^[a-f0-9]{64}$/.test(token)) {
    throw new Error("WhatsApp Cloud Run relay is not configured.");
  }
  return { endpoint: new URL("/v1/messages", url), token };
}

export function isWhatsAppEnabled() {
  return getTransport() !== null;
}

async function sendTemplate(kind: NotificationKind, phone: string, values: string[]) {
  const transport = getTransport();
  if (!transport) throw new Error("WhatsApp is disabled.");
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
