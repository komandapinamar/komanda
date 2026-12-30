import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { expect, it } from "vitest";
import { AnalyticsService } from "@/features/analytics/application/analytics.service";
import { createVerifiedTenantContext } from "@/lib/tenant-context/types";

const databaseTest = process.env.DATABASE_TEST_INTEGRATION === "1" ? it : it.skip;

databaseTest("counts only authorized gastronomy invoices by issue date, location and order channel", async () => {
  if (!process.env.DATABASE_DIRECT_URL) throw new Error("Missing test database");
  const db = new Client({ connectionString: process.env.DATABASE_DIRECT_URL });
  const tenant = randomUUID(), other = randomUUID(), branch = randomUUID();
  const service = new AnalyticsService();
  const summary = async (tenantId: string, source: "all" | "admin_direct" | "mercadopago_webhook" = "all") => {
    const context = createVerifiedTenantContext({
      tenantId, correlationId: randomUUID(), source: "administrative",
      actor: { kind: "user", userId: randomUUID(), membershipId: randomUUID(), role: "owner" },
    });
    const filter = { from: "2026-12-20T03:00:00.000Z", to: "2026-12-21T02:59:59.999Z", source };
    const dashboard = await service.getDashboardMetrics({ context, filter });
    const overview = await service.getOverviewMetrics({ context, filter });
    expect(overview.financial.issuedInvoicesCount).toBe(dashboard.financial.issuedInvoicesCount);
    expect(overview.financial.totalRevenue).toBe(dashboard.financial.totalRevenue);
    if (dashboard.financial.issuedInvoicesCount === undefined) {
      expect(overview.financial).not.toHaveProperty("issuedInvoicesCount");
    }
    return dashboard.financial;
  };
  async function sale(tenantId: string, locationId: string, ticket: number, source = "admin_direct") {
    const { rows } = await db.query(`with cart as (
      insert into carts(tenant_id,location_id,currency,subtotal,total,expires_at)
      values ($1,$2,'ARS',100,100,now()+interval '1 hour') returning id
    ) insert into orders(tenant_id,location_id,cart_id,purchase_number,source,
      payment_status,customer_snapshot,subtotal,total,currency,idempotency_key,created_at)
      select $1,$2,id,$3,$4,'paid','{}',100,100,'ARS',id::text,'2026-12-20 08:00-03' from cart returning id`,
    [tenantId, locationId, ticket, source]);
    return rows[0].id as string;
  }
  let number = 0;
  const issue = (order: string, type = "factura_b", status = "approved_arca", date = "2026-12-20") =>
    db.query(`insert into billing_documents(tenant_id,location_id,order_id,document_type,
      document_number,net_amount,total_amount,fiscal_status,issued_at,created_at)
      select tenant_id,location_id,id,$2,$3,100,100,$4,$5,'2026-12-20 12:00-03' from orders where id=$1`,
    [order, type, ++number, status, date + "T00:00:00-03:00"]);

  await db.connect();
  try {
    for (const id of [tenant, other]) {
      await db.query("insert into tenants(id,name,slug,normalized_slug,status) values ($1,'Test',$2,$2,'active')", [id, "test-" + id]);
      await db.query("insert into tenant_locations(id,tenant_id,name,timezone,is_primary) values ($1,$1,'Main','UTC',true)", [id]);
    }
    await db.query("insert into tenant_locations(id,tenant_id,name,timezone,is_primary) values ($1,$2,'Branch','UTC',false)", [branch, tenant]);
    const counter = await sale(tenant, tenant, 1);
    const online = await sale(tenant, tenant, 2, "mercadopago_webhook");
    await issue(await sale(tenant, branch, 3));
    await issue(await sale(other, other, 1));
    await issue(counter, "factura_b", "pending_arca");
    await issue(counter, "factura_b", "rejected_arca");
    await issue(counter, "ticket_interno", "internal_issued");
    await issue(counter, "nota_credito_b");
    await issue(counter, "nota_debito_b");
    await issue(counter, "recibo_x");
    await issue(counter, "factura_b", "approved_arca", "2026-12-21");
    expect((await summary(tenant)).issuedInvoicesCount).toBe(0);

    await issue(counter);
    await issue(counter, "factura_a");
    await issue(online, "factura_c");
    await db.query("update orders set created_at='2026-12-19 14:00-03' where id=$1", [online]);
    const all = await summary(tenant);
    expect(all.issuedInvoicesCount).toBe(3);
    expect(all.paidOrdersCount).toBe(1);
    expect(Number(all.totalRevenue)).toBe(100);
    expect((await summary(tenant, "admin_direct")).issuedInvoicesCount).toBe(2);
    expect((await summary(tenant, "mercadopago_webhook")).issuedInvoicesCount).toBe(1);

    await db.query(`update tenants set analytics_exclusions =
      '{["2026-12-19 13:00-03","2026-12-19 15:00-03")}' where id=$1`, [tenant]);
    expect((await summary(tenant)).issuedInvoicesCount).toBe(2);
    await db.query(`update tenants set analytics_exclusions =
      '{["2026-12-20 11:00-03","2026-12-20 13:00-03")}' where id=$1`, [tenant]);
    expect((await summary(tenant)).issuedInvoicesCount).toBe(0);
    await db.query("update tenants set preset='express_retail' where id=$1", [other]);
    expect(await summary(other)).not.toHaveProperty("issuedInvoicesCount");
  } finally {
    for (const table of ["billing_documents", "orders", "carts", "tenant_locations"]) {
      await db.query(`delete from ${table} where tenant_id in ($1,$2)`, [tenant, other]);
    }
    await db.query("delete from tenants where id in ($1,$2)", [tenant, other]);
    await db.end();
  }
});
