import { eq, sql } from "drizzle-orm";
import { mpFinancialRecords, tenantOrders, tenants } from "@/db/schema";
import type { TenantTransaction } from "@/db/tenant-transaction";

// Use the source, not the tender. Some MP orders have the default cash tender.
export function includedOrder(tenantId: string) {
  return sql`(${tenantOrders.source} <> 'mercadopago_webhook' or not (
    ${tenantOrders.createdAt} <@ (
      select ${tenants.mpAnalyticsExclusions} from ${tenants} where ${tenants.id} = ${tenantId}
    )::tstzmultirange
  ))`;
}

// A settlement can arrive after a pause ends. Use the same order date as the dashboard.
export function includedMpSettlement(tenantId: string) {
  return sql`exists (
    select 1 from ${tenantOrders}
    where ${tenantOrders.tenantId} = ${tenantId}
      and ${tenantOrders.id} = ${mpFinancialRecords.orderId}
      and ${includedOrder(tenantId)}
  )`;
}

const mpAnalyticsPaused = sql<boolean>`upper_inf(${tenants.mpAnalyticsExclusions})`;

export async function mpAnalyticsState(tx: TenantTransaction, tenantId: string) {
  const [state] = await tx.select({ mpAnalyticsPaused })
    .from(tenants).where(eq(tenants.id, tenantId));
  if (!state) throw new Error("Missing analytics tenant");
  return state;
}

export async function setMpAnalyticsPaused(tx: TenantTransaction, tenantId: string, pause: boolean) {
  // Atomic range union/subtraction preserves earlier pauses and makes retries idempotent.
  const future = sql`tstzmultirange(tstzrange(statement_timestamp(), null, '[)'))`;
  const [state] = await tx.update(tenants).set({
    mpAnalyticsExclusions: pause
      ? sql`${tenants.mpAnalyticsExclusions} + ${future}`
      : sql`${tenants.mpAnalyticsExclusions} - ${future}`,
  }).where(eq(tenants.id, tenantId)).returning({ mpAnalyticsPaused });
  if (!state) throw new Error("Missing analytics tenant");
  return state;
}
