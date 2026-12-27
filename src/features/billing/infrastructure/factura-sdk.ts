import "server-only";

import { z } from "zod";
import { config } from "@/lib/config";
import { wsfeConfig } from "./wsfe";
import { FACTURA_B, InvoiceError, type invoiceAmounts, type InvoiceRecord } from "@/features/billing/domain/manual-invoice";

export function billingConfig(tenantId: string) {
  const settings = config.facturaSdk();
  const { environment, issuerCuit, token, allowedTenant } = settings;
  if (allowedTenant && allowedTenant !== tenantId) {
    throw new InvoiceError(404, "RESOURCE_NOT_FOUND", "Recurso no encontrado.");
  }
  if (!allowedTenant || !issuerCuit || !/^\d{11}$/.test(issuerCuit) ||
      (environment !== "dev" && environment !== "prod") ||
      !token || /\s/.test(token) || token.length <= 9 ||
      (environment === "prod" && (process.env.KOMANDA_TEST_MODE === "1" ||
        !["prod", "production"].includes(process.env.KOMANDA_ENV ?? ""))) ||
      (environment === "dev" && config.isProduction())) {
    throw new InvoiceError(503, "INVOICE_NOT_CONFIGURED", "Falta configurar la facturación para este comercio.");
  }
  if (!token.startsWith("fsk_")) {
    return { environment, issuerCuit, token, wsfe: wsfeConfig(settings, environment, issuerCuit) } as const;
  }
  if (!token.startsWith(`fsk_${environment}_`)) {
    throw new InvoiceError(503, "INVOICE_NOT_CONFIGURED", "El token no corresponde al ambiente.");
  }
  return { environment, issuerCuit, token } as const;
}

const providerResponse = z.object({
  id: z.uuid(),
  idempotency_key: z.string(),
  verification: z.literal(false).optional(),
  invoice_type: z.literal(FACTURA_B),
  currency: z.literal("PES"),
  total_amount: z.number().positive(),
  issuer: z.object({ tax_id: z.string() }),
  status: z.enum(["approved", "rejected", "failed", "queued", "processing", "cancelled"]),
});

const authorization = z.object({
  sales_point: z.int().min(1).max(99999),
  number: z.int().positive().max(99999999),
  invoice_date: z.iso.date(),
  cae: z.string().regex(/^\d{14}$/),
  cae_expiration: z.iso.date(),
  pdf_url: z.url().optional().catch(undefined),
});

type Request = {
  token: string;
  key: string;
  total: string;
  amounts: ReturnType<typeof invoiceAmounts>;
  record: InvoiceRecord;
  lookup: boolean;
};

export async function requestInvoice({ token, key, total, amounts, record, lookup }: Request) {
  const amount = Number(total);
  const base = "https://app.afipsdk.com/api/v1/invoices";
  const response = await fetch(lookup ? `${base}/${record.providerId}` : base, {
    method: lookup ? "GET" : "POST",
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
    headers: {
      Authorization: `Bearer ${token}`,
      ...(!lookup && { "Content-Type": "application/json", "Idempotency-Key": key }),
    },
    body: lookup ? undefined : JSON.stringify({
      sync: true,
      issuer_cuit: record.issuerCuit,
      invoice_type: FACTURA_B,
      concept: 1,
      currency: "PES",
      receiver: { doc_type: 99, doc_number: "0", vat_condition: 5, name: "A CONSUMIDOR FINAL", address: "NR" },
      amounts: { net: Number(amounts.netAmount), vat: Number(amounts.vatAmount), total: amount },
      vat_items: amounts.vatBreakdown.map(item => ({
        id: item.aliquotId, base: Number(item.baseAmount), amount: Number(item.vatAmount),
      })),
      sale_condition: record.saleCondition,
      items: record.items,
    }),
  });
  if (!response.ok) {
    if (!lookup && [400, 401, 403, 422].includes(response.status)) {
      return { status: "failed" as const };
    }
    throw new Error("FACTURA_SDK_UNAVAILABLE");
  }
  const raw: unknown = await response.json();
  const result = providerResponse.parse(raw);
  if (result.idempotency_key !== key || result.issuer.tax_id !== record.issuerCuit ||
      result.total_amount !== amount || (record.providerId && result.id !== record.providerId)) {
    throw new Error("INVOICE_MISMATCH");
  }
  const status = result.status === "queued" || result.status === "processing" ? "pending" : result.status;
  if (status !== "approved") return { status, providerId: result.id } as const;
  const approved = authorization.parse(raw);
  const pdf = approved.pdf_url && new URL(approved.pdf_url);
  const pdfUrl = pdf && pdf.origin === "https://app.afipsdk.com" &&
    pdf.pathname === `/api/v1/invoices/${result.id}/pdf` && !pdf.username && !pdf.password && pdf.searchParams.get("token")
    ? pdf.href : undefined;
  return { status, providerId: result.id, approved, pdfUrl } as const;
}
