import { eq } from "drizzle-orm";
import { z } from "zod";
import type { TenantTransaction } from "@/db/tenant-transaction";
import { withTenantTransaction } from "@/db/tenant-transaction";
import { tenants } from "@/db/schema";
import { PrintAgentService } from "@/features/printing/application/print-agent.service";
import { PrintJobRepository } from "@/features/printing/infrastructure/print-job.repository";
import type { OrderView } from "@/features/orders/infrastructure/order.repository";
import { IdempotencyService } from "@/lib/idempotency/idempotency.service";
import { createVerifiedTenantContext, type TenantContext } from "@/lib/tenant-context/types";
import { committedEvent, observeOperation, operationIdentifiers } from "@/lib/observability/telemetry";

const printJobResultSchema = z
  .object({
    status: z.enum(["printed", "failed"]),
    attemptNumber: z.number().int().positive(),
    errorCode: z.string().trim().max(120).optional(),
    errorMessage: z.string().trim().max(500).optional(),
  })
  .strict();

export class PrintJobNotFoundError extends Error {}
export class PrintJobConflictError extends Error {}

export class PrintJobService {
  constructor(private readonly agents = new PrintAgentService()) {}

  async agentContextFromToken(token: string, correlationId: string) {
    const agent = await this.agents.resolveToken(token);
    return createVerifiedTenantContext({
      tenantId: agent.tenantId,
      locationId: agent.locationId,
      correlationId,
      source: "agent",
      actor: {
        kind: "agent",
        agentId: agent.agentId,
        locationId: agent.locationId,
      },
    });
  }

  async claim(token: string, correlationId: string) {
    const context = await this.agentContextFromToken(token, correlationId);
    return observeOperation("print.claim", context, () => withTenantTransaction(context, async (transaction) => {
      const result = await new PrintJobRepository(transaction, context).claimNext();
      if (result) operationIdentifiers({ jobId: result.job.id, orderId: result.job.orderId });
      if (result) committedEvent("print.claimed", { result: "ok" });
      return result;
    }));
  }

  async reportResult(input: {
    token: string;
    correlationId: string;
    jobId: string;
    idempotencyKey: string;
    body: unknown;
  }) {
    const request = printJobResultSchema.parse(input.body);
    const context = await this.agentContextFromToken(input.token, input.correlationId);
    return observeOperation("print.report", { ...context, jobId: input.jobId }, () => withTenantTransaction(context, async (transaction) => {
      const idempotency = new IdempotencyService(transaction);
      const claim = await idempotency.claim({
        tenantId: context.tenantId,
        scope: `print-result:${input.jobId}:${request.attemptNumber}`,
        key: input.idempotencyKey,
        request,
        retentionSeconds: 7 * 24 * 60 * 60,
      });
      if (claim.replayed) {
        return claim.body;
      }

      const job = await new PrintJobRepository(transaction, context).reportResult({
        jobId: input.jobId,
        attemptNumber: request.attemptNumber,
        status: request.status,
        errorCode: request.errorCode,
        errorMessage: request.errorMessage,
      });
      if (!job) {
        throw new PrintJobNotFoundError("Print job not found.");
      }
      const response = {
        jobId: job.id,
        status: job.status,
        attemptNumber: job.attemptCount,
        printedAt: job.printedAt?.toISOString() ?? null,
        nextAttemptAt: job.nextAttemptAt?.toISOString() ?? null,
      };
      await idempotency.complete(claim.recordId, 200, response);
      return response;
    }));
  }

  async enqueueOrderTicketInTransaction(
    transaction: TenantTransaction,
    context: TenantContext,
    order: OrderView,
  ) {
    return observeOperation("print.enqueue", { ...context, orderId: order.id }, () =>
      this.enqueueTicket(transaction, context, order));
  }

  private async enqueueTicket(
    transaction: TenantTransaction,
    context: TenantContext,
    order: OrderView,
  ) {
    // Gating de cocina (AD-3): nunca encolar comandas de órdenes en efectivo
    // impagas. Otros medios (pasarela) conservan su comportamiento previo.
    if (order.source === "pedidosya" && (order.pedidosYa?.printVia !== "agent" || order.pedidosYa.test ||
        order.fulfillmentStatus === "awaiting_acceptance" ||
        order.fulfillmentStatus === "cancelled" || order.fulfillmentStatus === "delivered")) return null;
    if (order.tender === "cash" && order.paymentStatus !== "paid") {
      return null;
    }

    const repository = new PrintJobRepository(transaction, context);
    if (!(await repository.tenantPrintingEnabled())) {
      return null;
    }
    const [tenant] = await transaction
      .select({ name: tenants.name })
      .from(tenants)
      .where(eq(tenants.id, context.tenantId))
      .limit(1);
    return repository.create({
      locationId: order.locationId,
      orderId: order.id,
      idempotencyKey: `order:${order.id}:kitchen-ticket`,
      payload: buildTicketPayload(order, tenant?.name),
    });
  }
}

function buildTicketPayload(order: OrderView, tenantName?: string) {
  const scheduledNote = order.scheduledFor
    ? `[PROGRAMADO: ${new Intl.DateTimeFormat("es-AR", {
        dateStyle: "short",
        timeStyle: "short",
        timeZone: "America/Argentina/Buenos_Aires",
      }).format(new Date(order.scheduledFor))}]`
    : null;
  const channel = order.pedidosYa;
  const channelNote = channel && [
    channel.test ? "PRUEBA" : null,
    "PedidosYa #" + (channel.shortCode || channel.code),
    { rider: "Repartidor de PedidosYa", vendor: "Envío propio", pickup: "Retiro en local" }[channel.delivery],
    channel.address,
    order.paymentStatus === "pending" && (channel.delivery === "rider"
      ? "El repartidor cobra al cliente"
      : "Cobrar al cliente $" + (channel.collectFromCustomer ?? order.total)),
    channel.delivery === "rider" && Number(channel.payRestaurant) > 0 &&
      "Recibir del repartidor $" + channel.payRestaurant,
    channel.stockWarning && "Revisar stock y productos sin vincular",
  ].filter(Boolean).join(" · ");
  const combinedNotes = [channelNote, scheduledNote, order.notes]
    .filter(Boolean)
    .join(" — ");

  return {
    orderId: order.id,
    purchaseNumber: order.purchaseNumber,
    source: order.source,
    ...(channel ? { paymentStatus: order.paymentStatus } : {}),
    copies: order.source === "admin_direct" ? 2 : 1,
    tenant: tenantName ?? "Komanda",
    customer: order.customer,
    notes: combinedNotes || undefined,
    scheduledFor: order.scheduledFor ?? undefined,
    currency: order.currency,
    amount: order.total,
    approvedAt: order.approvedAt ?? order.createdAt,
    items: order.lines.map((line) => ({
      id: line.sourceItemId ?? line.sourceComboId ?? line.id,
      name: line.name,
      itemType: line.itemType ?? "unit",
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      lineTotal: line.lineTotal,
      note: line.note ?? undefined,
      options: line.options.map((option) => ({
        name: option.name,
        priceDelta: option.priceDelta,
        quantity: option.quantity,
      })),
    })),
    summary: {
      subtotal: order.subtotal,
      discountTotal: order.discountTotal,
      total: order.total,
    },
  };
}
