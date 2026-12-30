import "server-only";

import { randomUUID } from "node:crypto";
import { and, eq, isNotNull, ne, sql } from "drizzle-orm";
import { billingDocuments, orderLines, tenantOrders } from "@/db/schema";
import { withTenantTransaction } from "@/db/tenant-transaction";
import { appendAuditEvent } from "@/lib/audit/audit.service";
import type { TenantContext } from "@/lib/tenant-context/types";
import { ForbiddenRoleError, OrderNotFoundError } from "@/features/orders/application/order-errors";
import {
  fiscalQr, invoiceAmounts, invoiceItems, InvoiceError, validateSale, type Confirmation, type InvoiceRecord,
} from "../domain/manual-invoice";
import { requestWsfe } from "../infrastructure/wsfe";
import { billingConfig, requestInvoice } from "../infrastructure/factura-sdk";

type Document = typeof billingDocuments.$inferSelect;
type Order = typeof tenantOrders.$inferSelect;

function summary(order: Order, issuer: Pick<InvoiceRecord, "environment" | "issuerCuit">, vatAmount: string) {
  return {
    orderId: order.id, purchaseNumber: String(order.purchaseNumber),
    total: order.total, vatAmount, currency: order.currency, invoiceType: "B",
    environment: issuer.environment, issuerCuit: issuer.issuerCuit,
  };
}

function view(order: Order, document: Document) {
  const record = document.facturaSdk!;
  const base = summary(order, record, document.vatAmount);
  if (record.status !== "approved") {
    if (record.status === "submitting") {
      const interrupted = Date.now() - document.updatedAt.getTime() > 30_000;
      return { ...base, status: interrupted ? "uncertain" as const : "pending" as const };
    }
    return { ...base, status: record.status };
  }
  const invoice = {
    pointOfSale: document.pointOfSale!,
    invoiceNumber: Number(document.documentNumber),
    invoiceDate: record.invoiceDate!,
    cae: document.cae!,
    caeDueDate: document.caeExpiresAt!.toISOString().slice(0, 10),
    pdfUrl: record.pdfUrl,
  };
  return {
    ...base, status: record.status,
    invoice: { ...invoice, qrData: fiscalQr({ ...invoice, issuerCuit: base.issuerCuit, total: base.total }) },
  };
}

function stalePreview(): never {
  throw new InvoiceError(409, "INVOICE_PREVIEW_CHANGED", "El pedido o la configuración cambió. Volvé a consultar.");
}

export async function manualInvoice(context: TenantContext, orderId: string, confirmation?: Confirmation) {
  if (context.source !== "administrative" || context.actor.kind !== "user" ||
      !["owner", "admin", "employee"].includes(context.actor.role)) throw new ForbiddenRoleError();
  const { tenantId } = context;
  if (confirmation && (confirmation.confirmed !== true || confirmation.invoiceType !== "B" ||
      confirmation.expectedOrderId !== orderId)) stalePreview();
  const issuer = billingConfig(tenantId);
  const whereOrder = and(eq(tenantOrders.tenantId, tenantId), eq(tenantOrders.id, orderId));
  const whereInvoice = and(eq(billingDocuments.tenantId, tenantId),
    eq(billingDocuments.orderId, orderId), isNotNull(billingDocuments.facturaSdk));

  const action = await withTenantTransaction(context, async (tx) => {
    const [order] = await tx.select().from(tenantOrders).where(whereOrder).for("update");
    if (!order) throw new OrderNotFoundError();
    const [saved] = await tx.select().from(billingDocuments).where(whereInvoice).for("update");
    const previous = saved?.facturaSdk;
    if (previous && (saved.documentType !== "factura_b" ||
        previous.issuerCuit !== issuer.issuerCuit || previous.environment !== issuer.environment ||
        saved.totalAmount !== order.total)) stalePreview();
    const amounts = invoiceAmounts(order.total);
    const current = saved ? view(order, saved) : { ...summary(order, issuer, amounts.vatAmount), status: "ready" as const };
    if (current.status === "approved" || current.status === "rejected" || current.status === "cancelled") {
      return { result: current };
    }
    if (previous && previous.wsfe?.pointOfSale !== issuer.wsfe?.pointOfSale) stalePreview();
    if (current.status === "pending") {
      return previous?.status === "pending" && previous.providerId ? { order, saved, lookup: true } : { result: current };
    }
    if (!confirmation && current.status === "uncertain" && previous?.wsfe?.reservation) {
      return { order, saved, lookup: true };
    }
    validateSale(order);
    if (!confirmation) return { result: current };
    if (confirmation.environment !== issuer.environment || confirmation.expectedIssuerCuit !== issuer.issuerCuit ||
        confirmation.expectedVatAmount !== current.vatAmount ||
        confirmation.expectedTotal !== order.total || confirmation.expectedStatus !== current.status) stalePreview();

    const wsfe = issuer.wsfe && {
      ...previous?.wsfe, pointOfSale: issuer.wsfe.pointOfSale, attempt: randomUUID(),
    };
    if (wsfe) {
      const series = [tenantId, issuer.environment, issuer.issuerCuit, wsfe.pointOfSale].join(":");
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${series}, 0))`);
      const data = billingDocuments.facturaSdk;
      const [busy] = await tx.select({ id: billingDocuments.id }).from(billingDocuments).where(and(
        eq(billingDocuments.tenantId, tenantId), ne(billingDocuments.orderId, orderId),
        eq(billingDocuments.documentType, "factura_b"), eq(billingDocuments.fiscalStatus, "pending_arca"),
        sql`${data}->>'issuerCuit' = ${issuer.issuerCuit} and ${data}->>'environment' = ${issuer.environment}
          and ${data}->'wsfe'->>'pointOfSale' = ${String(wsfe.pointOfSale)}
          and ${data}->>'status' in ('submitting','uncertain')`,
      )).limit(1);
      if (busy) throw new InvoiceError(409, "INVOICE_POINT_BUSY", "Resolvé la factura pendiente de este punto de venta.");
    }
    const now = new Date();
    let claim: Document;
    if (previous) {
      [claim] = await tx.update(billingDocuments).set({
        facturaSdk: { ...previous, wsfe, status: "submitting" },
        fiscalStatus: "pending_arca", updatedAt: now,
      }).where(whereInvoice).returning();
    } else {
      const lines = await tx.select({
        name: orderLines.name, quantity: orderLines.quantity, lineTotal: orderLines.lineTotal,
      }).from(orderLines).where(and(eq(orderLines.tenantId, tenantId), eq(orderLines.orderId, orderId)))
        .orderBy(orderLines.createdAt, orderLines.id);
      const record: InvoiceRecord = {
        status: "submitting", wsfe, environment: issuer.environment, issuerCuit: issuer.issuerCuit,
        items: invoiceItems(lines, order.total, order.discountTotal),
        saleCondition: { cash: "Contado", mercadopago: "Mercado Pago", posnet: "Tarjeta" }[order.tender],
      };
      [claim] = await tx.insert(billingDocuments).values({
        tenantId, orderId, locationId: order.locationId, documentType: "factura_b",
        pointOfSale: null, documentNumber: null, fiscalStatus: "pending_arca", facturaSdk: record,
        currency: order.currency, ...amounts, totalAmount: order.total,
        discountAmount: order.discountTotal, customerDocType: "CF", updatedAt: now,
      }).returning();
    }
    await appendAuditEvent(tx, context, {
      action: "order.invoice.confirm", resourceType: "order", resourceId: orderId, outcome: "allowed",
      metadata: { documentId: claim.id, environment: issuer.environment },
    });
    return { order, saved: claim, lookup: false };
  });
  if (action.result) return action.result;

  const { order, saved, lookup } = action;
  let record = saved.facturaSdk!;
  const result = issuer.wsfe ? await requestWsfe({
    lookupOnly: lookup, credentials: issuer.wsfe, token: issuer.token, total: saved.totalAmount, amounts: saved, record,
    reserve: async (reservation) => {
      const wsfe = record.wsfe!;
      const reserved = { ...record, wsfe: { ...wsfe, reservation } };
      await withTenantTransaction(context, async (tx) => {
        const [duplicate] = await tx.select({ id: billingDocuments.id }).from(billingDocuments).where(and(
          eq(billingDocuments.tenantId, tenantId), eq(billingDocuments.documentType, "factura_b"),
          eq(billingDocuments.pointOfSale, wsfe.pointOfSale), eq(billingDocuments.documentNumber, BigInt(reservation.number)),
        ));
        if (duplicate) stalePreview();
        const [row] = await tx.update(billingDocuments).set({ facturaSdk: reserved, updatedAt: new Date() })
          .where(and(whereInvoice, eq(billingDocuments.id, saved.id),
            sql`${billingDocuments.facturaSdk}->'wsfe'->>'attempt' = ${wsfe.attempt}
              and ${billingDocuments.facturaSdk}->>'status' = 'submitting'`))
          .returning({ id: billingDocuments.id });
        if (!row) stalePreview();
      });
      record = reserved;
    },
  }) : await requestInvoice({
    token: issuer.token, key: `komanda:${tenantId}:${order.id}`, total: saved.totalAmount, amounts: saved, record, lookup,
  }).catch(() => {
    if (lookup) throw new InvoiceError(502, "INVOICE_LOOKUP_FAILED", "No se pudo consultar la factura.");
    return record.providerId
      ? { status: "pending", providerId: record.providerId } as const
      : { status: "uncertain" } as const;
  });
  if (lookup && issuer.wsfe && result.status !== "approved") return view(order, saved);
  return withTenantTransaction(context, async (tx) => {
    const [current] = await tx.select().from(billingDocuments).where(whereInvoice).for("update");
    if (current.facturaSdk?.status !== record.status ||
        (record.wsfe ? current.facturaSdk.wsfe?.attempt !== record.wsfe.attempt
          : current.updatedAt.getTime() !== saved.updatedAt.getTime())) return view(order, current);
    const approved = result.status === "approved" ? result.approved : null;
    const status = result.status;
    const [updated] = await tx.update(billingDocuments).set({
      facturaSdk: {
        ...record, status, providerId: "providerId" in result ? result.providerId : record.providerId,
        invoiceDate: approved?.invoice_date, pdfUrl: "pdfUrl" in result ? result.pdfUrl : undefined,
      },
      fiscalStatus: approved ? "approved_arca" :
        status === "rejected" || status === "cancelled" ? "rejected_arca" : "pending_arca",
      pointOfSale: approved?.sales_point, documentNumber: approved && BigInt(approved.number),
      cae: approved?.cae, caeExpiresAt: approved && new Date(approved.cae_expiration),
      issuedAt: approved ? new Date(`${approved.invoice_date}T00:00:00-03:00`) : undefined,
      updatedAt: new Date(),
    }).where(whereInvoice).returning();
    await appendAuditEvent(tx, context, {
      action: "order.invoice.result", resourceType: "order", resourceId: orderId,
      outcome: approved || status === "pending" ? "allowed" : "failed",
      metadata: { documentId: updated.id, status },
    });
    return view(order, updated);
  });
}
