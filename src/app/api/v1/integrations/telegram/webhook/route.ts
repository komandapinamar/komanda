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
    const chatId = await consumeTelegramLink(update);
    if (!chatId) return new Response(null, { status: 200 });
    return Response.json({
      method: "sendMessage",
      chat_id: chatId,
      text: "Telegram vinculado. Vas a recibir acá los pedidos pendientes de cobro en efectivo. Podés desactivar los avisos en Configuración de Komanda.",
    });
  } catch {
    // Ask Telegram to retry without returning any request or database details.
    return new Response(null, { status: 500 });
  }
}
