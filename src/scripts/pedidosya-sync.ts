import "dotenv/config";

// As in outbox-dispatch, install the CLI shim before loading any server modules.
const serverOnly = require.resolve("server-only");
require.cache[serverOnly] = {
  id: serverOnly,
  filename: serverOnly,
  loaded: true,
  exports: {},
} as NodeModule;

async function run() {
  const { loadRuntimeConfig } = await import("@/lib/config");
  loadRuntimeConfig({ role: "worker" });
  const { checkPedidosYa, runPedidosYaRound } =
    await import("@/features/pedidosya/application/worker");
  if (process.argv.includes("--check")) {
    const { runtimePool } = await import("@/db");
    try {
      const result = await checkPedidosYa(process.argv.includes("--login"));
      process.stdout.write(JSON.stringify(result, null, 2) + "\n");
    } catch (error) {
      process.stderr.write(
        (error instanceof Error ? error.message : "No se pudo verificar PedidosYa.") + "\n",
      );
      process.exitCode = 1;
    } finally {
      await runtimePool.end();
    }
    return;
  }
  const { initializeTelemetry } = await import("@/lib/observability/telemetry");
  await initializeTelemetry("komanda-pedidosya");
  const { runWorkerLoop } = await import("@/workers/runtime/worker-runtime");
  const result = await runWorkerLoop({
    name: "pedidosya",
    intervalMs: 10_000,
    once: process.argv.includes("--once"),
    // Cloud Scheduler can only invoke a job once a minute. Keep this execution
    // alive for six attempts, then drain any in-flight operation before exit.
    signal: process.argv.includes("--minute") ? AbortSignal.timeout(55_000) : undefined,
    run: runPedidosYaRound,
  });
  if (result.lastError) process.exitCode = 1;
}

run().catch(() => {
  process.stderr.write("Unable to start PedidosYa worker. Check runtime configuration.\n");
  process.exitCode = 1;
});
