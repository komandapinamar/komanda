import "dotenv/config";
import { z } from "zod";
import { loadRuntimeConfig } from "@/lib/config";

async function main() {
  const args = process.argv.slice(2);
  const scope = args.filter((arg) => arg.startsWith("--tenant="));
  if (scope.length > 1 || args.some((arg) => arg !== "--apply" && !arg.startsWith("--tenant="))) {
    throw new Error("Expected [--tenant=UUID] [--apply]");
  }
  const tenantId = scope.length ? z.uuid().parse(scope[0].slice("--tenant=".length)) : undefined;
  const apply = args.includes("--apply");
  // Load mounted secrets before @/db reads DATABASE_URL at module initialization.
  loadRuntimeConfig({ role: "worker" });
  const { runtimePool } = await import("@/db");
  try {
    const { backfillMedia } = await import("@/features/catalog/application/media-backfill");
    const counts = await backfillMedia({ apply, tenantId });
    process.stdout.write(JSON.stringify({ apply, ...counts }) + "\n");
    if (counts.failed) process.exitCode = 1;
  } finally {
    await runtimePool.end();
  }
}

main().catch(() => {
  process.stderr.write("Media backfill failed. Check the arguments, runtime configuration and storage access.\n");
  process.exitCode = 1;
});
