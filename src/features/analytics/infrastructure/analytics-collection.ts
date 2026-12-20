import { eq, sql, type AnyColumn } from "drizzle-orm";
import { cashRegisterMovements, mpFinancialRecords, tenantOrders, tenants } from "@/db/schema";
import type { TenantTransaction } from "@/db/tenant-transaction";

export function includedAt(tenantId: string, timestamp: AnyColumn) {
  return sql`not (${timestamp} <@ (
    select ${tenants.analyticsExclusions} from ${tenants} where ${tenants.id} = ${tenantId}
  )::tstzmultirange)`;
}

// Keep historical MP-only intervals scoped to their original orders.
export function includedOrder(tenantId: string) {
  return sql`${includedAt(tenantId, tenantOrders.createdAt)} and
    (${tenantOrders.source} <> 'pedidosya' or (
      ${tenantOrders.fulfillmentStatus} not in ('awaiting_acceptance', 'cancelled')
      and ${tenantOrders.pedidosYa}->'info'->>'test' = 'false'
    )) and
    (${tenantOrders.source} <> 'mercadopago_webhook' or not (
      ${tenantOrders.createdAt} <@ (
        select ${tenants.mpAnalyticsExclusions} from ${tenants} where ${tenants.id} = ${tenantId}
      )::tstzmultirange
    ))`;
}

// Delayed payments and refunds must not reintroduce an excluded order.
function includedLinkedOrder(tenantId: string, orderId: AnyColumn) {
  return sql`exists (
    select 1 from ${tenantOrders}
    where ${tenantOrders.tenantId} = ${tenantId}
      and ${tenantOrders.id} = ${orderId}
      and ${includedOrder(tenantId)}
  )`;
}

export function includedMpSettlement(tenantId: string) {
  return sql`${includedAt(tenantId, mpFinancialRecords.settlementDate)}
    and ${includedLinkedOrder(tenantId, mpFinancialRecords.orderId)}`;
}

export function includedCashMovement(tenantId: string) {
  return sql`${includedAt(tenantId, cashRegisterMovements.occurredAt)}
    and (${cashRegisterMovements.orderId} is null
      or ${includedLinkedOrder(tenantId, cashRegisterMovements.orderId)})`;
}

const analyticsPaused = sql<boolean>`upper_inf(${tenants.analyticsExclusions})`;
const pauseState = {
  analyticsPaused,
  mpAnalyticsPaused: sql<boolean>`${analyticsPaused} or upper_inf(${tenants.mpAnalyticsExclusions})`,
};

export async function analyticsState(tx: TenantTransaction, tenantId: string) {
  const [state] = await tx.select(pauseState)
    .from(tenants).where(eq(tenants.id, tenantId));
  if (!state) throw new Error("Missing analytics tenant");
  return state;
}

export async function setAnalyticsPaused(tx: TenantTransaction, tenantId: string, pause: boolean) {
  // Atomic range union/subtraction preserves earlier pauses and makes retries idempotent.
  const future = sql`tstzmultirange(tstzrange(statement_timestamp(), null, '[)'))`;
  const [state] = await tx.update(tenants).set({
    analyticsExclusions: pause
      ? sql`${tenants.analyticsExclusions} + ${future}`
      : sql`${tenants.analyticsExclusions} - ${future}`,
    mpAnalyticsExclusions: pause ? undefined : sql`${tenants.mpAnalyticsExclusions} - ${future}`,
  }).where(eq(tenants.id, tenantId)).returning(pauseState);
  if (!state) throw new Error("Missing analytics tenant");
  return state;
}

// Serialize menu writes with pause changes so an in-flight summary cannot
// overwrite a pre-pause session once collection has stopped.
export async function menuCollectionWindow(tx: TenantTransaction, tenantId: string) {
  const [state] = await tx.select({
    analyticsPaused,
    resumedAt: sql<number | null>`ceil(extract(epoch from upper(${tenants.analyticsExclusions})) * 1000)::float8`,
  }).from(tenants).where(eq(tenants.id, tenantId)).for("share");
  if (!state) throw new Error("Missing analytics tenant");
  return state;
}
