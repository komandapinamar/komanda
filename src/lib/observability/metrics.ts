import { recordMetric } from "./telemetry";

import { isTestEnvironment } from "@/lib/config/environment";

export type MetricEvent =
  | "provisioning.completed"
  | "provisioning.failed"
  | "entitlement.denied"
  | "rls.denied"
  | "webhook.processed"
  | "webhook.ignored"
  | "order.event"
  | "outbox.created"
  | "print.lease.claimed"
  | "print.lease.expired"
  | "outbox.claimed"
  | "outbox.dispatched"
  | "outbox.failed"
  | "outbox.retry_scheduled"
  | "outbox.dead_lettered"
  | "outbox.consumer_applied"
  | "outbox.consumer_skipped"
  | "outbox.claim_stalled"
  | "payment.verification_required"
  | "payment.reconciled"
  | "payment.reconciliation_failed"
  | "payment.reconciliation_scanned"
  | "payment.verification_lag_alert"
  | "worker.iteration_completed"
  | "worker.iteration_failed"
  | "storefront.purge"
  | "migration.reported"
  | "identity.password_reset.delivery_failed";

export type MetricFields = {
  tenantId?: string;
  correlationId?: string;
  result?: "ok" | "denied" | "failed" | "ignored";
  latencyMs?: number;
  count?: number;
  tags?: Record<string, string>;
};

export function emitMetric(event: MetricEvent, fields: MetricFields = {}) {
  recordMetric(event, fields);
  const payload = {
    event,
    tenantId: fields.tenantId,
    correlationId: fields.correlationId,
    result: fields.result,
    latencyMs: fields.latencyMs,
    count: fields.count ?? 1,
    tags: fields.tags ?? {},
    emittedAt: new Date().toISOString(),
  };

  if (!isTestEnvironment()) {
    console.info("[metric]", JSON.stringify(payload));
  }

  return payload;
}
