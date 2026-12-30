import "server-only";

import { Pool } from "pg";
import { getTableName, is, Table } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "@/db/schema";
import { currentStorefrontRead } from "@/lib/observability/storefront";
import { observeDatabaseWrites } from "./write-observer";

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error(
    "Missing DATABASE_URL. Runtime code must never fall back to the migration-owner connection.",
  );
}

const globalForDb = globalThis as typeof globalThis & {
  __komandaDbPool?: Pool;
};

function positiveInteger(value: string | undefined, fallback: number) {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error("DATABASE_POOL_MAX must be a positive integer.");
  }
  return parsed;
}

// Keep one provider-neutral TCP pool per application process. Tenant context is
// always transaction-local; no authorization state is retained on a pooled
// connection between requests.
function createRuntimePool() {
  const pool = new Pool({
    connectionString: databaseUrl,
    max: positiveInteger(process.env.DATABASE_POOL_MAX, 10),
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 30_000,
  });
  const schemaTables = new Set(Object.values(schema).flatMap((value) =>
    is(value, Table) ? [getTableName(value)] : [],
  ));
  observeDatabaseWrites(pool, schemaTables);
  // Drizzle checks out a client via the promise overload. Measure checkout
  // separately from BEGIN, set_config and individual statements.
  pool.connect = new Proxy(pool.connect, {
    apply(connect, receiver, args) {
      const timing = currentStorefrontRead();
      if (!timing || args.length) return Reflect.apply(connect, receiver, args);
      const started = performance.now();
      return Reflect.apply(connect, receiver, args).finally(() => {
        timing.poolMs += performance.now() - started;
      });
    },
  });
  return pool;
}

// Next can evaluate multiple route bundles in one production process. Keep
// DATABASE_POOL_MAX a per-process bound even if this module is loaded twice.
export const runtimePool = globalForDb.__komandaDbPool ??= createRuntimePool();

export const db = drizzle(runtimePool, { schema });
