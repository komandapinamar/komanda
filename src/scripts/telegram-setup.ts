import "dotenv/config";
import { loadRuntimeConfig } from "@/lib/config";
import { registerTelegramWebhook } from "@/features/orders/infrastructure/telegram.client";

async function main() {
  loadRuntimeConfig({ role: "worker" });
  await registerTelegramWebhook();
  process.stdout.write("Webhook de Telegram registrado.\n");
}

main().catch(() => {
  process.stderr.write(
    "No se pudo registrar el webhook. Verificá el dominio HTTPS, las variables de Telegram y que el token corresponda al bot.\n",
  );
  process.exitCode = 1;
});
