import "server-only";

import { sql } from "drizzle-orm";
import { db } from "@/db";
import type { TenantContext } from "@/lib/tenant-context/types";
import { withDatabaseLogContext } from "@/lib/observability/telemetry";

export type TenantTransaction = Parameters<
  Parameters<typeof db.transaction>[0]
>[0];

export type PlatformServiceContext = {
  serviceId: string;
  correlationId: string;
};

// Start at REPEATABLE READ before setting any transaction-local RLS context.
// The first SELECT (including set_config) already fixes the snapshot.
export const readSnapshot = {
  isolationLevel: "repeatable read",
  accessMode: "read only",
} as const;

function transactionWithLogContext<T>(
  identifiers: { tenantId?: string; correlationId?: string },
  callback: (transaction: TenantTransaction) => Promise<T>,
  config?: typeof readSnapshot,
) {
  return withDatabaseLogContext(identifiers, () => db.transaction(callback, config));
}

export async function setTenantTransactionContext(
  transaction: TenantTransaction,
  tenantId: string,
) {
  await transaction.execute(
    sql`select set_config('app.tenant_id', ${tenantId}, true)`,
  );
}

export async function withPlatformServiceTransaction<T>(
  context: PlatformServiceContext,
  callback: (transaction: TenantTransaction) => Promise<T>,
  config?: typeof readSnapshot,
) {
  return transactionWithLogContext({ correlationId: context.correlationId }, async (transaction) => {
    await transaction.execute(
      sql`select
        set_config('app.tenant_id', '', true),
        set_config('app.user_id', '', true),
        set_config('app.service_id', ${context.serviceId}, true),
        set_config('app.agent_id', '', true),
        set_config('app.correlation_id', ${context.correlationId}, true)`,
    );
    return callback(transaction);
  }, config);
}

export async function withIdentityTransaction<T>(
  input: {
    userId?: string;
    sessionTokenDigest?: string;
    tenantId?: string;
    correlationId: string;
  },
  callback: (transaction: TenantTransaction) => Promise<T>,
) {
  return transactionWithLogContext({ tenantId: input.tenantId, correlationId: input.correlationId }, async (transaction) => {
    await transaction.execute(
      sql`select
        set_config('app.tenant_id', ${input.tenantId ?? ""}, true),
        set_config('app.user_id', ${input.userId ?? ""}, true),
        set_config('app.service_id', '', true),
        set_config('app.agent_id', '', true),
        set_config('app.session_token_digest', ${input.sessionTokenDigest ?? ""}, true),
        set_config('app.correlation_id', ${input.correlationId}, true)`,
    );
    return callback(transaction);
  });
}

function actorSettings(context: TenantContext) {
  switch (context.actor.kind) {
    case "user":
      return { userId: context.actor.userId, serviceId: "", agentId: "" };
    case "service":
      return { userId: "", serviceId: context.actor.serviceId, agentId: "" };
    case "agent":
      return { userId: "", serviceId: "", agentId: context.actor.agentId };
    case "system":
      return { userId: "", serviceId: context.actor.process, agentId: "" };
    case "anonymous":
      return { userId: "", serviceId: "", agentId: "" };
  }
}

export async function withTenantTransaction<T>(
  context: TenantContext,
  callback: (transaction: TenantTransaction) => Promise<T>,
  config?: typeof readSnapshot,
): Promise<T> {
  return transactionWithLogContext({ tenantId: context.tenantId, correlationId: context.correlationId }, async (transaction) => {
    const actor = actorSettings(context);

    await transaction.execute(
      sql`select
        set_config('app.tenant_id', ${context.tenantId}, true),
        set_config('app.user_id', ${actor.userId}, true),
        set_config('app.service_id', ${actor.serviceId}, true),
        set_config('app.agent_id', ${actor.agentId}, true),
        set_config('app.correlation_id', ${context.correlationId}, true)`,
    );

    return callback(transaction);
  }, config);
}

export async function withTenantIdTransaction<T>(
  tenantId: string,
  callback: (transaction: TenantTransaction) => Promise<T>,
): Promise<T> {
  return transactionWithLogContext({ tenantId }, async (transaction) => {
    await transaction.execute(
      sql`select set_config('app.tenant_id', ${tenantId}, true)`,
    );
    return callback(transaction);
  });
}
