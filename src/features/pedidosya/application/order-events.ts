import { and, eq, inArray } from "drizzle-orm";
import { tenantPrintJobs } from "@/db/schema";
import type { TenantTransaction } from "@/db/tenant-transaction";
import type { OrderView } from "@/features/orders/infrastructure/order.repository";
import { PrintJobService } from "@/features/printing/application/print-job.service";
import { appendAuditEvent } from "@/lib/audit/audit.service";
import { appendOutboxEvent } from "@/lib/outbox/outbox.service";
import type { TenantContext } from "@/lib/tenant-context/types";

export async function recordOrderChange(
  tx: TenantTransaction,
  context: TenantContext,
  order: OrderView,
  event: string,
  print = false,
) {
  const payload = {
    orderId: order.id,
    source: order.source,
    version: order.version,
    fulfillmentStatus: order.fulfillmentStatus,
    paymentStatus: order.paymentStatus,
  };
  await appendAuditEvent(tx, context, {
    action: "pedidosya." + event,
    resourceType: "order",
    resourceId: order.id,
    outcome: order.pedidosYa?.syncError ? "failed" : "allowed",
    metadata: payload,
  });
  const aggregate = { aggregateType: "order", aggregateId: order.id, payload };
  await appendOutboxEvent(tx, context, { ...aggregate, eventType: event });
  if (print && order.pedidosYa?.printVia === "agent" && !order.pedidosYa.test) {
    const job = await new PrintJobService().enqueueOrderTicketInTransaction(tx, context, order);
    if (job)
      await appendOutboxEvent(tx, context, { ...aggregate, eventType: "print.intent.created" });
  }
  if (order.fulfillmentStatus === "cancelled") {
    await tx
      .update(tenantPrintJobs)
      .set({ status: "cancelled", updatedAt: new Date() })
      .where(
        and(
          eq(tenantPrintJobs.tenantId, context.tenantId),
          eq(tenantPrintJobs.orderId, order.id),
          inArray(tenantPrintJobs.status, ["pending", "failed", "processing"]),
        ),
      );
  }
}
