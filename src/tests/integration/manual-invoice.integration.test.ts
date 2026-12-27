import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { expect, it, vi } from "vitest";
import { manualInvoice } from "@/features/billing/application/manual-invoice.service";
import { createVerifiedTenantContext } from "@/lib/tenant-context/types";

const databaseTest = process.env.DATABASE_TEST_INTEGRATION === "1" ? it : it.skip;

databaseTest("only confirms the selected order, serializes double clicks and recovers uncertain requests", async () => {
  if (!process.env.DATABASE_DIRECT_URL) throw new Error("Missing test database");
  const db = new Client({ connectionString: process.env.DATABASE_DIRECT_URL });
  const tenantId = randomUUID(), userId = randomUUID(), membershipId = randomUUID();
  const context = createVerifiedTenantContext({
    tenantId, correlationId: randomUUID(), source: "administrative",
    actor: { kind: "user", userId, role: "employee", membershipId },
  });
  const issuerCuit = "20111111112";
  vi.stubEnv("KOMANDA_ENV", "test");
  vi.stubEnv("AFIPSDK_TENANT_ID", tenantId);
  vi.stubEnv("AFIPSDK_ACCESS_TOKEN", "fsk_dev_simulated");
  vi.stubEnv("AFIPSDK_CUIT", issuerCuit);
  vi.stubEnv("AFIPSDK_ENV", "dev");
  const confirmOrder = (expectedOrderId: string) => ({
    expectedOrderId,
    confirmed: true, invoiceType: "B", docType: "FINAL", expectedIssuerCuit: issuerCuit,
    environment: "dev", expectedTotal: "149.90", expectedVatAmount: "26.02", expectedStatus: "ready",
  } as const);
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  const providerInvoice = (id: string, orderId: string, number: number) => ({
    id, issuer: { tax_id: issuerCuit }, invoice_type: 6, idempotency_key: `komanda:${tenantId}:${orderId}`,
    total_amount: 149.90, currency: "PES", status: "approved", number, sales_point: 1,
    cae: "76412345678901", cae_expiration: "2026-12-30", invoice_date: "2026-12-20",
  });
  await db.connect();
  try {
    await db.query("INSERT INTO tenants(id,name,slug,normalized_slug,status) VALUES ($1,'Test',$2,$2,'active')",
      [tenantId, "invoices-" + tenantId]);
    await db.query("INSERT INTO tenant_locations(id,tenant_id,name,timezone,is_primary) VALUES ($1,$1,'Local','UTC',true)", [tenantId]);
    await db.query("INSERT INTO users(id,email,normalized_email,status) VALUES ($1,$2,$2,'active')", [userId, userId + "@example.test"]);
    await db.query("INSERT INTO tenant_memberships(id,tenant_id,user_id,role) VALUES ($1,$2,$3,'employee')", [membershipId, tenantId, userId]);
    const orders = await db.query<{ id: string }>(`WITH carts_created AS (
      INSERT INTO carts(tenant_id, location_id, currency, subtotal, discount_total, total, expires_at)
        SELECT $1,$1,'ARS',150,0.10,149.90,now()+interval '1 hour' FROM generate_series(1,7) RETURNING id
    ) INSERT INTO orders(tenant_id,location_id,cart_id,purchase_number,source,payment_status,customer_snapshot,subtotal,discount_total,total,currency,idempotency_key)
        SELECT $1,$1,id,row_number() over(),'admin_direct','paid','{}',150,0.10,149.90,'ARS',id::text FROM carts_created RETURNING id`, [tenantId]);
    await db.query(`INSERT INTO order_lines(tenant_id, order_id, name, quantity, unit_price, line_total)
       SELECT tenant_id,id,'Tostado',1,150,150 FROM orders WHERE tenant_id=$1`, [tenantId]);
    const [selected, ignored, timeout, pending, rejected, unpaid, blocked] = orders.rows.map(row => row.id);
    await db.query("UPDATE orders SET payment_status='pending' WHERE id=$1", [unpaid]);
    const confirmation = confirmOrder(selected);
    const otherTenant = createVerifiedTenantContext({ ...context, tenantId: randomUUID() });
    await expect(manualInvoice(otherTenant, selected, confirmation)).rejects.toMatchObject({ status: 404 });
    const worker = createVerifiedTenantContext({ ...context, actor: { kind: "system", process: "payments" } });
    await expect(manualInvoice(worker, selected, confirmation)).rejects.toMatchObject({ code: "FORBIDDEN_ROLE" });
    await expect(manualInvoice(context, unpaid, confirmOrder(unpaid))).rejects.toMatchObject({ code: "ORDER_NOT_BILLABLE" });
    await expect(manualInvoice(context, selected, { ...confirmation, expectedTotal: "150.00" }))
      .rejects.toMatchObject({ code: "INVOICE_PREVIEW_CHANGED" });
    await expect(manualInvoice(context, ignored, confirmation)).rejects.toMatchObject({ code: "INVOICE_PREVIEW_CHANGED" });
    await expect(manualInvoice(context, selected, { ...confirmation, expectedVatAmount: "0.00" }))
      .rejects.toMatchObject({ code: "INVOICE_PREVIEW_CHANGED" });
    expect(await manualInvoice(context, ignored)).toMatchObject({ status: "ready" });
    expect(await manualInvoice(context, selected)).toMatchObject({ status: "ready", total: "149.90", invoiceType: "B", vatAmount: "26.02" });
    expect(fetcher).not.toHaveBeenCalled();
    expect((await db.query("SELECT * FROM billing_documents WHERE tenant_id=$1", [tenantId])).rows).toEqual([]);

    const first = providerInvoice(randomUUID(), selected, 1);
    fetcher.mockResolvedValueOnce(Response.json(first));
    const double = await Promise.all([manualInvoice(context, selected, confirmation), manualInvoice(context, selected, confirmation)]);
    expect(double.map(item => item.status)).toContain("approved");
    expect(fetcher).toHaveBeenCalledTimes(1);
    const result = await manualInvoice(context, selected);
    expect(result).toMatchObject({ status: "approved", invoice: { invoiceNumber: 1, cae: first.cae, caeDueDate: "2026-12-30" } });
    expect(await manualInvoice(context, selected, confirmation)).toEqual(result);
    expect(fetcher).toHaveBeenCalledTimes(1);
    const persisted = await db.query("SELECT order_id,document_type,fiscal_status,vat_amount,net_amount,vat_breakdown FROM billing_documents WHERE tenant_id=$1", [tenantId]);
    expect(persisted.rows).toEqual([{
      order_id: selected, document_type: "factura_b", fiscal_status: "approved_arca",
      vat_amount: "26.02", net_amount: "123.88",
      vat_breakdown: [{ aliquotId: 5, baseAmount: "123.88", vatAmount: "26.02" }],
    }]);
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toMatchObject({
      invoice_type: 6, amounts: { net: 123.88, vat: 26.02, total: 149.9 },
      vat_items: [{ id: 5, base: 123.88, amount: 26.02 }],
      items: [{ description: "Tostado", subtotal: 149.9, unit_price: 149.9, quantity: 1 }],
    });

    fetcher.mockRejectedValueOnce(new Error("timeout"));
    expect(await manualInvoice(context, timeout, confirmOrder(timeout))).toMatchObject({ status: "uncertain" });
    expect(await manualInvoice(context, timeout)).toMatchObject({ status: "uncertain" });
    await expect(manualInvoice(context, timeout, confirmOrder(timeout))).rejects.toMatchObject({ code: "INVOICE_PREVIEW_CHANGED" });
    expect(fetcher).toHaveBeenCalledTimes(2);
    fetcher.mockResolvedValueOnce(Response.json(providerInvoice(randomUUID(), timeout, 2)));
    expect(await manualInvoice(context, timeout, { ...confirmOrder(timeout), expectedStatus: "uncertain" })).toMatchObject({ status: "approved" });
    const [, original, retry] = fetcher.mock.calls;
    expect(original[1].headers["Idempotency-Key"]).toBe(`komanda:${tenantId}:${timeout}`);
    expect(retry[1].headers).toEqual(original[1].headers);
    expect(retry[1].body).toBe(original[1].body);

    const queued = providerInvoice(randomUUID(), pending, 3);
    fetcher.mockResolvedValueOnce(Response.json({ ...queued, status: "queued" }, { status: 202 }));
    expect(await manualInvoice(context, pending, confirmOrder(pending))).toMatchObject({ status: "pending" });
    fetcher.mockResolvedValueOnce(Response.json(queued));
    expect(await manualInvoice(context, pending)).toMatchObject({ status: "approved" });
    expect(fetcher.mock.calls.at(-1)?.[1].method).toBe("GET");

    fetcher.mockResolvedValueOnce(Response.json({ ...providerInvoice(randomUUID(), rejected, 4), status: "rejected" }));
    expect(await manualInvoice(context, rejected, confirmOrder(rejected))).toMatchObject({ status: "rejected" });
    expect(await manualInvoice(context, rejected, confirmOrder(rejected))).toMatchObject({ status: "rejected" });
    expect(fetcher).toHaveBeenCalledTimes(6);
    expect((await db.query("SELECT * FROM billing_documents WHERE order_id=$1", [ignored])).rowCount).toBe(0);
    expect((await db.query("SELECT * FROM audit_events WHERE tenant_id=$1 AND action='order.invoice.confirm' AND actor_user_id=$2",
      [tenantId, userId])).rowCount).toBe(5);

    vi.stubEnv("AFIPSDK_ACCESS_TOKEN", "test-web-services");
    vi.stubEnv("AFIPSDK_POINT_OF_SALE", "9");
    vi.stubEnv("AFIPSDK_CERT", "-----BEGIN CERTIFICATE-----\\nexample");
    vi.stubEnv("AFIPSDK_KEY", "-----BEGIN PRIVATE KEY-----\\nexample");
    expect(await manualInvoice(context, selected)).toEqual(result);
    const ticket = { token: "ticket-test", sign: "signature-test" };
    const series = { CbteTipo: 6, PtoVta: 9 };
    const last = { FECompUltimoAutorizadoResult: { ...series, CbteNro: 25 } };
    const next = confirmOrder(ignored);
    fetcher.mockClear();
    fetcher.mockResolvedValueOnce(Response.json(ticket)).mockResolvedValueOnce(Response.json(last))
      .mockRejectedValueOnce(new Error("connection lost"));
    const attempts = await Promise.all([manualInvoice(context, ignored, next), manualInvoice(context, ignored, next)]);
    expect(attempts.map(a => a.status)).toContain("uncertain");
    expect(fetcher).toHaveBeenCalledTimes(3);
    const issued = JSON.parse(fetcher.mock.calls[2][1].body).params.FeCAEReq.FeDetReq.FECAEDetRequest;
    expect(issued).toMatchObject({ CbteDesde: 26, CbteHasta: 26, ImpNeto: 123.88, ImpIVA: 26.02, ImpTotal: 149.90 });
    const saved = (await db.query("SELECT factura_sdk FROM billing_documents WHERE order_id=$1", [ignored])).rows[0].factura_sdk;
    expect(saved).toMatchObject({ status: "uncertain", wsfe: { pointOfSale: 9, reservation: { number: 26 } } });
    expect(JSON.stringify(saved)).not.toMatch(/ticket-test|signature-test|test-web-services|PRIVATE KEY|CERTIFICATE/);
    fetcher.mockResolvedValueOnce(Response.json(ticket)).mockResolvedValueOnce(Response.json({
      FECompConsultarResult: { Errors: { Err: { Code: 602 } } },
    }));
    expect(await manualInvoice(context, ignored)).toMatchObject({ status: "uncertain" });
    expect(JSON.parse(fetcher.mock.calls[4][1].body).method).toBe("FECompConsultar");
    await expect(manualInvoice(context, blocked, confirmOrder(blocked))).rejects.toMatchObject({ code: "INVOICE_POINT_BUSY" });
    vi.stubEnv("AFIPSDK_POINT_OF_SALE", "10");
    await expect(manualInvoice(context, ignored, { ...next, expectedStatus: "uncertain" })).rejects.toMatchObject({ code: "INVOICE_PREVIEW_CHANGED" });
    vi.stubEnv("AFIPSDK_POINT_OF_SALE", "9");
    expect(fetcher).toHaveBeenCalledTimes(5);
    fetcher.mockResolvedValueOnce(Response.json(ticket)).mockResolvedValueOnce(Response.json({
      FECompConsultarResult: { ResultGet: {
        ...issued, ...series, Resultado: "A", CodAutorizacion: "72111111111111", FchVto: "20990101", EmisionTipo: "CAE",
      } },
    }));
    const restored = await manualInvoice(context, ignored, { ...next, expectedStatus: "uncertain" });
    expect(restored).toMatchObject({ status: "approved", invoice: { invoiceNumber: 26, pointOfSale: 9, cae: "72111111111111" } });
    expect(await manualInvoice(context, ignored)).toEqual(restored);
    expect(fetcher).toHaveBeenCalledTimes(7);
    expect(JSON.parse(fetcher.mock.calls[6][1].body).method).toBe("FECompConsultar");
    fetcher.mockResolvedValueOnce(new Response(null, { status: 401 }));
    expect(await manualInvoice(context, blocked, confirmOrder(blocked))).toMatchObject({ status: "failed" });
  } finally {
    try {
      await db.query("SET app.allow_audit_purge = 'on'");
      for (const table of ["audit_events", "billing_documents", "order_lines", "orders", "carts", "tenant_counters",
        "public_search_tenants", "tenant_memberships", "tenant_locations"]) {
        await db.query("DELETE FROM " + table + " WHERE tenant_id=$1", [tenantId]);
      }
      await db.query("DELETE FROM tenants WHERE id=$1", [tenantId]);
      await db.query("DELETE FROM users WHERE id=$1", [userId]);
    } finally {
      await db.end();
    }
  }
});
