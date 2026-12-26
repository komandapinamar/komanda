import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  fiscalQr, invoiceAmounts, invoiceItems, type InvoiceRecord, validateSale,
} from "@/features/billing/domain/manual-invoice";
import { billingConfig, requestInvoice } from "@/features/billing/infrastructure/factura-sdk";

const tenant = "11111111-1111-4111-8111-111111111111";
const issuerCuit = "20111111112";
const token = "fsk_dev_local-test";
const key = "komanda:test:order";
const id = "11111111-1111-4111-8111-111111111112";
const record: InvoiceRecord = {
  environment: "dev", issuerCuit, status: "pending", saleCondition: "Contado",
  items: invoiceItems([{ name: "Café", quantity: 3, lineTotal: "300.00" }], "299.99", "0.01"),
};
const request = { token, key, total: "299.99", amounts: invoiceAmounts("299.99"), record, lookup: false };
const invoice = {
  id, issuer: { tax_id: issuerCuit }, invoice_type: 6, idempotency_key: key,
  total_amount: 299.99, currency: "PES", status: "approved", number: 48, sales_point: 2,
  cae: "76412345678901", cae_expiration: "2026-12-30", invoice_date: "2026-12-20",
  pdf_url: `https://app.afipsdk.com/api/v1/invoices/${id}/pdf?token=simulated`,
};

describe("manual Factura B", () => {
  beforeEach(() => {
    vi.stubEnv("KOMANDA_ENV", "test");
    vi.stubEnv("KOMANDA_TEST_MODE", "1");
    vi.stubEnv("AFIPSDK_TENANT_ID", tenant);
    vi.stubEnv("AFIPSDK_ACCESS_TOKEN", token);
    vi.stubEnv("AFIPSDK_CUIT", issuerCuit);
    vi.stubEnv("AFIPSDK_ENV", "dev");
  });

  it("requires an explicitly selected tenant, issuer, environment and matching token", () => {
    expect(billingConfig(tenant)).toEqual({ token, issuerCuit, environment: "dev" });
    expect(() => billingConfig("other")).toThrow();
    for (const name of ["AFIPSDK_TENANT_ID", "AFIPSDK_CUIT", "AFIPSDK_ACCESS_TOKEN", "AFIPSDK_ENV"]) {
      const saved = process.env[name];
      vi.stubEnv(name, "");
      expect(() => billingConfig(tenant)).toThrow();
      vi.stubEnv(name, saved);
    }
    vi.stubEnv("AFIPSDK_ACCESS_TOKEN", "fsk_prod_local-test");
    expect(() => billingConfig(tenant)).toThrow();
    vi.stubEnv("AFIPSDK_ENV", "prod");
    expect(() => billingConfig(tenant)).toThrow();
    vi.stubEnv("KOMANDA_ENV", "prod");
    expect(() => billingConfig(tenant)).toThrow();
    vi.stubEnv("KOMANDA_TEST_MODE", "0");
    expect(billingConfig(tenant).environment).toBe("prod");
    vi.stubEnv("AFIPSDK_ACCESS_TOKEN", token);
    vi.stubEnv("AFIPSDK_ENV", "dev");
    expect(() => billingConfig(tenant)).toThrow();
  });

  it("reports the VAT in the discounted total and keeps item prices inclusive without buyer PII", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json(invoice));
    vi.stubGlobal("fetch", fetcher);
    expect(await requestInvoice(request)).toMatchObject({ status: "approved", pdfUrl: invoice.pdf_url });
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe("https://app.afipsdk.com/api/v1/invoices");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({ "Idempotency-Key": key, Authorization: `Bearer ${token}` });
    expect(JSON.parse(init.body)).toEqual({
      sync: true, issuer_cuit: issuerCuit, invoice_type: 6, currency: "PES", concept: 1,
      receiver: { doc_type: 99, doc_number: "0", vat_condition: 5, name: "A CONSUMIDOR FINAL", address: "NR" },
      amounts: { total: 299.99, net: 247.93, vat: 52.06 },
      vat_items: [{ id: 5, base: 247.93, amount: 52.06 }],
      sale_condition: "Contado",
      items: [
        { description: "Café", quantity: 1, unit_price: 99.99, subtotal: 99.99 },
        { description: "Café", quantity: 2, unit_price: 100, subtotal: 200 },
      ],
    });
  });

  it.each([null, "invalid", "https://untrusted.test/pdf", `https://app.afipsdk.com/api/v1/invoices/${id}/pdf`])(
    "preserves the authorization without exposing an invalid PDF link %s", async (pdf_url) => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ ...invoice, pdf_url })));
      const result = await requestInvoice(request);
      expect(result).toMatchObject({ status: "approved", approved: { cae: invoice.cae } });
      expect(result).not.toHaveProperty("pdfUrl", expect.any(String));
    },
  );

  it.each([
    ["1210.00", "1000.00", "210.00"],
    ["149.90", "123.88", "26.02"],
    ["0.01", "0.01", "0.00"],
    ["299.99", "247.93", "52.06"],
  ])("extracts 21 percent VAT from %s without increasing the total", (total, netAmount, vatAmount) => {
    expect(invoiceAmounts(total)).toEqual({
      netAmount, vatAmount, vatBreakdown: [{ aliquotId: 5, baseAmount: netAmount, vatAmount }],
    });
  });

  it("validates line totals and allocates discounts across products", () => {
    const lines = [
      { name: "Pan", quantity: 1, lineTotal: "33.00" },
      { name: "Bebida", quantity: 2, lineTotal: "67.00" },
    ];
    const items = invoiceItems(lines, "90.00", "10.00");
    expect(items.map(x => x.subtotal)).toEqual([29.7, 60.3]);
    expect(() => invoiceItems(lines, "90.01", "10.00")).toThrow();
    expect(() => invoiceItems([], "90.01", "0.00")).toThrow();
  });

  it.each([
    { paymentStatus: "pending" }, { paymentStatus: "failed" }, { paymentStatus: "refunded" },
    { paymentStatus: "verification_required" }, { fulfillmentStatus: "cancelled" },
    { currency: "USD" }, { total: "0.00" }, { total: "10000000.00" },
  ])("does not issue for %o", (change) => {
    expect(() => validateSale({
      currency: "ARS", paymentStatus: "paid", fulfillmentStatus: "ready", total: "299.99", ...change,
    })).toThrow();
  });

  it.each([
    { idempotency_key: "another" }, { total_amount: 1 }, { invoice_type: 11 }, { verification: true },
    { issuer: { tax_id: "20333333334" } }, { cae: "" }, { cae_expiration: "2026-02-30" },
  ])("discards unverified approvals %o", async (change) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ ...invoice, ...change })));
    await expect(requestInvoice(request)).rejects.toThrow();
  });

  it.each(["queued", "processing", "failed", "rejected", "cancelled"])("never marks %s approved", async (status) => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ ...invoice, status }));
    vi.stubGlobal("fetch", fetcher);
    const response = await requestInvoice({ ...request, record: { ...record, providerId: id }, lookup: true });
    expect(response).toEqual({ status: ["queued", "processing"].includes(status) ? "pending" : status, providerId: id });
    expect(fetcher).toHaveBeenCalledWith(`https://app.afipsdk.com/api/v1/invoices/${id}`, expect.objectContaining({
      method: "GET", body: undefined,
    }));
  });

  it("creates the ARCA QR from the authorization and final amount", () => {
    const qr = fiscalQr({
      invoiceDate: invoice.invoice_date, issuerCuit, invoiceNumber: 48, pointOfSale: 2, total: "299.99", cae: invoice.cae,
    });
    expect(qr).toMatch(/^https:\/\/www\.arca\.gob\.ar\/fe\/qr\/\?p=/);
    expect(JSON.parse(Buffer.from(qr.split("?p=")[1], "base64").toString())).toEqual({
      ver: 1, cuit: Number(issuerCuit), fecha: "2026-12-20", ptoVta: 2, tipoCmp: 6, nroCmp: 48,
      importe: 299.99, moneda: "PES", ctz: 1, tipoCodAut: "E", codAut: Number(invoice.cae),
    });
  });
});
