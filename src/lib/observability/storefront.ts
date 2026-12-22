import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { recordDatabaseLog } from "./telemetry";

type Timings = {
  tenantId?: string;
  revision?: number;
  cache?: "hit" | "miss" | "coalesced";
  poolMs: number;
  sqlCount: number;
  sqlMs: number;
};

const processState = globalThis as typeof globalThis & {
  __komandaCatalogReads?: AsyncLocalStorage<Timings>;
};
const reads = processState.__komandaCatalogReads ??= new AsyncLocalStorage<Timings>();

export function currentStorefrontRead() {
  return reads.getStore();
}

export async function measureCatalog<T>(
  variant: "menu" | "api",
  correlationId: string,
  read: (timing: Timings) => Promise<T>,
) {
  const timing: Timings = { poolMs: 0, sqlCount: 0, sqlMs: 0 };
  const start = performance.now();
  try {
    return await reads.run(timing, read, timing);
  } finally {
    recordDatabaseLog("storefront.catalog", {
      "komanda.catalog.variant": variant,
      "komanda.catalog.cache": timing.cache ?? "unresolved",
      "komanda.catalog.revision": timing.revision,
      "komanda.db.pool_ms": timing.poolMs,
      "komanda.db.sql_count": timing.sqlCount,
      "komanda.db.sql_ms": timing.sqlMs,
      "komanda.catalog.duration_ms": performance.now() - start,
    }, { tenantId: timing.tenantId, correlationId });
  }
}
