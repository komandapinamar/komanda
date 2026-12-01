import "dotenv/config";

// Install the standalone server-only shim before loading the jobs or the DB.
const serverOnlyPath = require.resolve("server-only");
require.cache[serverOnlyPath] = {
  id: serverOnlyPath,
  filename: serverOnlyPath,
  loaded: true,
  exports: {},
} as unknown as NodeModule;

export async function runWhatsAppDispatchScript(once = process.argv.includes("--once")) {
  const { loadRuntimeConfig } = await import("@/lib/config");
  loadRuntimeConfig({ role: "worker" });

  if (!process.env.KOMANDA_WHATSAPP_ACCESS_TOKEN?.trim() ||
      !process.env.KOMANDA_WHATSAPP_PHONE_NUMBER_ID?.trim()) {
    throw new Error("Configure KOMANDA_WHATSAPP_ACCESS_TOKEN and KOMANDA_WHATSAPP_PHONE_NUMBER_ID.");
  }

  const readyEnabled = Boolean(process.env.KOMANDA_WHATSAPP_READY_TEMPLATE?.trim());
  const ownerCashEnabled = Boolean(process.env.KOMANDA_WHATSAPP_OWNER_CASH_TEMPLATE?.trim());
  if (!readyEnabled && !ownerCashEnabled) {
    throw new Error("Configure at least one WhatsApp template.");
  }

  const { initializeTelemetry, shutdownTelemetry } = await import("@/lib/observability/telemetry");
  await initializeTelemetry("komanda-whatsapp");
  const { runWorkerLoop } = await import("@/workers/runtime/worker-runtime");
  const { runtimePool } = await import("@/db");

  try {
    const { dispatchReadyWhatsApp } = await import("@/features/orders/application/dispatch-ready-whatsapp.job");
    const { dispatchOwnerCashWhatsApp } = await import("@/features/orders/application/dispatch-owner-cash-whatsapp.job");
    const jobs = [
      { name: "whatsapp-ready", enabled: readyEnabled, run: dispatchReadyWhatsApp },
      { name: "whatsapp-owner-cash", enabled: ownerCashEnabled, run: dispatchOwnerCashWhatsApp },
    ];
    const results = await Promise.allSettled(jobs.filter(({ enabled }) => enabled).map(({ name, run }) =>
      runWorkerLoop({
        name,
        intervalMs: 5 * 60 * 1000,
        once,
        closePool: false,
        shutdownTelemetryOnExit: false,
        run,
      }),
    ));
    for (const result of results) {
      if (result.status === "rejected") throw result.reason;
      if (result.value.lastError) throw result.value.lastError;
    }
  } finally {
    try {
      await runtimePool.end();
    } finally {
      await shutdownTelemetry();
    }
  }
}

if (process.argv[1]?.endsWith("/whatsapp-dispatch.ts")) {
  runWhatsAppDispatchScript().catch((error: unknown) => {
    process.stderr.write(`[whatsapp-dispatch] Error: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
