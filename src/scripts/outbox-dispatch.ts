import "dotenv/config";

// In standalone CLI execution via tsx, "server-only" throws because the Next.js
// react-server condition is not present. Stubbing it in require.cache permits
// application services and @/db to execute safely in CLI cron runners.
//
// The stub has to be installed before anything that imports it, and ESM
// hoists static imports above the module body. Every import that reaches
// "server-only" (directly or through @/db) must therefore be dynamic.
try {
  const serverOnlyPath = require.resolve("server-only");
  require.cache[serverOnlyPath] = {
    id: serverOnlyPath,
    filename: serverOnlyPath,
    loaded: true,
    exports: {},
  } as unknown as NodeModule;
} catch {
  // no-op
}

/**
 * Worker de la outbox.
 *
 * Uso:
 *   npm run outbox:dispatch            # proceso continuo
 *   npm run outbox:dispatch -- --once  # una ronda y sale (job programado)
 *
 * Variables de entorno:
 *   OUTBOX_DISPATCH_INTERVAL_MS  espera entre rondas (por defecto 2000)
 *   OUTBOX_DISPATCH_BATCH_SIZE   eventos por ronda (por defecto 25)
 */
export async function runOutboxDispatchScript() {
  const { loadRuntimeConfig } = await import("@/lib/config");
  const { initializeTelemetry, shutdownTelemetry } = await import("@/lib/observability/telemetry");
  loadRuntimeConfig({ role: "worker" });
  await initializeTelemetry("komanda-outbox");
  const { parseWorkerInterval, runWorkerLoop } = await import(
    "@/workers/runtime/worker-runtime"
  );
  const { dispatchOutboxOnce } = await import(
    "@/workers/outbox/outbox-dispatch-worker"
  );

  const { flushStorefrontPurges } = await import("@/features/tenancy/application/storefront-purge");
  const { emitMetric } = await import("@/lib/observability/metrics");
  const once = process.argv.includes("--once");
  const intervalMs = parseWorkerInterval(
    process.env.OUTBOX_DISPATCH_INTERVAL_MS,
    2_000,
  );
  const batchSize = parseWorkerInterval(
    process.env.OUTBOX_DISPATCH_BATCH_SIZE,
    25,
  );

  // Keep the existing notification queue and leases in the shared process.
  let nextNotificationsAt = 0;
  async function runRound() {
    const result = await dispatchOutboxOnce({ batchSize });
    await flushStorefrontPurges().catch(() => {
      emitMetric("storefront.purge", { result: "failed" });
    });
    if (!process.env.AWS_WHATSAPP_PHONE_NUMBER_ID || !process.env.WHATSAPP_META_API_VERSION ||
        Date.now() < nextNotificationsAt) return result;
    nextNotificationsAt = Date.now() + 300_000;
    if (process.env.KOMANDA_WHATSAPP_READY_TEMPLATE) {
      const { dispatchReadyWhatsApp } = await import("@/features/orders/application/dispatch-ready-whatsapp.job");
      await dispatchReadyWhatsApp(batchSize);
    }
    return result;
  }

  const { telegramSenderEnabled } = await import("@/features/orders/infrastructure/telegram.client");
  const { dispatchTelegramCashAlerts } = await import("@/workers/outbox/telegram-cash.consumer");
  const { runtimePool } = await import("@/db");
  const shared = { intervalMs, once, closePool: false, shutdownTelemetryOnExit: false };
  try {
    const [result] = await Promise.all([
      runWorkerLoop({ ...shared, name: "outbox-dispatch", run: runRound }),
      telegramSenderEnabled() && runWorkerLoop({
        ...shared,
        name: "telegram-cash",
        run: () => dispatchTelegramCashAlerts(batchSize),
      }),
    ]);
    return result;
  } finally {
    await runtimePool.end();
    await shutdownTelemetry();
  }
}

if (process.argv[1] && process.argv[1].includes("outbox-dispatch")) {
  runOutboxDispatchScript()
    .then(() => {
      process.exit(0);
    })
    .catch((error) => {
      process.stderr.write(
        `[outbox-dispatch] Error: ${error instanceof Error ? error.message : String(error)}\n`,
      );
      process.exit(1);
    });
}
