import {
  consumeTelegramLink,
  validTelegramWebhookSecret,
} from "@/features/tenancy/application/telegram-cash-alerts.service";

export async function POST(request: Request) {
  if (!validTelegramWebhookSecret(request.headers.get("X-Telegram-Bot-Api-Secret-Token"))) {
    return new Response(null, { status: 401 });
  }
  const update: unknown = await request.json().catch(() => null);
  try {
    const linked = await consumeTelegramLink(update);
    if (!linked) return new Response(null, { status: 200 });
    const business = linked.business.replace(/\s+/g, " ").trim().slice(0, 120);
    return Response.json({
      method: "sendMessage",
      chat_id: linked.chatId,
      text: `✅ ¡Listo! Tu comercio está conectado.\n\nVas a recibir acá los avisos de pedidos en efectivo de ${business}.`,
      link_preview_options: { is_disabled: true },
      protect_content: true,
    });
  } catch {
    // Ask Telegram to retry without returning any request or database details.
    return new Response(null, { status: 500 });
  }
}
