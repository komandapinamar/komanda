import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { expect, it, vi } from "vitest";
import { AnalyticsService } from "@/features/analytics/application/analytics.service";
import { createVerifiedTenantContext } from "@/lib/tenant-context/types";
import { GET as exportOrders } from "@/app/api/v1/tenants/[tenantId]/analytics/export/route";
import { administrativeTenantContext } from "@/features/identity/web/tenant-authority";

vi.mock("@/features/identity/web/tenant-authority", () => ({
  administrativeTenantContext: vi.fn(),
}));

const databaseTest = process.env.DATABASE_TEST_INTEGRATION === "1" ? it : it.skip;

databaseTest("MP pauses exclude only the selected tenant's MP orders and survive resume", async () => {
  if (!process.env.DATABASE_DIRECT_URL) throw new Error("Missing test database");
  const db = new Pool({ connectionString: process.env.DATABASE_DIRECT_URL });
  const service = new AnalyticsService();
  const a = randomUUID();
  const b = randomUUID();
  const contextFor = (tenantId: string) => createVerifiedTenantContext({
    tenantId, correlationId: randomUUID(), source: "administrative",
    actor: { kind: "user", role: "owner", userId: randomUUID(), membershipId: randomUUID() },
  });
  const context = contextFor(a);
  async function sale(tenant: string, ticket: number, source = "mercadopago_webhook") {
    const { rows: [order] } = await db.query(
      `with cart as (
         insert into carts(tenant_id,location_id,currency,subtotal,total,expires_at)
         values ($1,$1,'ARS',100,100,now()+interval '1 hour') returning id
       )
       insert into orders(tenant_id,location_id,cart_id,purchase_number,source,
         payment_status,customer_snapshot,subtotal,total,currency,idempotency_key)
       select $1,$1,id,$2,$3,'paid','{}',100,100,'ARS',id::text from cart returning id`,
      [tenant, ticket, source],
    );
    await db.query(
      `insert into order_lines(tenant_id,order_id,name,quantity,unit_price,line_total)
       values ($1,$2,$3,1,100,100)`, [tenant, order.id, "item-" + ticket],
    );
    return order.id;
  }
  try {
    for (const tenant of [a, b]) {
      await db.query("insert into tenants(id,name,slug,normalized_slug,status) values ($1,'Test',$2,$2,'active')", [tenant, "test-" + tenant]);
      await db.query("insert into tenant_locations(id,tenant_id,name,timezone,is_primary) values ($1,$1,'Test','UTC',true)", [tenant]);
    }
    await sale(a, 1);
    expect(await service.setPaused(context, { paused: true })).toEqual({ mpAnalyticsPaused: true });
    const excluded = await sale(a, 2);
    await service.setPaused(context, { paused: true });
    await sale(a, 3, "admin_direct");
    await sale(b, 4);
    const during = await service.getDashboardMetrics({ context });
    expect(during.mpAnalyticsPaused).toBe(true);
    expect(during.financial.paidOrdersCount).toBe(2);
    expect((await service.getDashboardMetrics({ context: contextFor(b) })).financial.paidOrdersCount).toBe(1);
    await service.setPaused(context, { paused: false });
    await sale(a, 5);
    await service.setPaused(context, { paused: true });
    await sale(a, 6);
    await service.setPaused(context, { paused: false });
    await db.query(
      `insert into mp_financial_records(tenant_id,location_id,order_id,mp_payment_id,
       gross_amount,fee_amount,net_received_amount,settlement_date)
       values ($1,$1,$2,$3,100,0,100,now())`, [a, excluded, randomUUID()],
    );
    const after = await service.getDashboardMetrics({ context });
    expect(after.mpAnalyticsPaused).toBe(false);
    expect(after.financial.paidOrdersCount).toBe(3);
    expect(Number(after.financial.mpWaterfall.grossAmount)).toBe(0);
    expect(after.financial.mpWaterfall.releaseSchedule).toHaveLength(0);
    expect(after.kitchenDelays.pendingOrders).toHaveLength(3);
    expect(after.topProducts.byQuantity).toHaveLength(3);
    expect(after.revenueTimeline[0].ordersCount).toBe(3);
    expect(after.tenderBreakdown[0].ordersCount).toBe(3);
    expect((await db.query("select * from orders where tenant_id=$1", [a])).rowCount).toBe(5);
    expect((await db.query("select * from v_analytics_order_items where tenant_id=$1", [a])).rowCount).toBe(3);
    vi.mocked(administrativeTenantContext).mockResolvedValueOnce(context);
    const csv = await exportOrders(new Request("https://kda.ar/export"), { params: Promise.resolve({ tenantId: a }) });
    expect(csv.status).toBe(200);
    const text = await csv.text();
    expect(text).toContain("item-3");
    expect(text).not.toMatch(/item-[246]/);
    expect(text.split("\n")).toHaveLength(4);
  } finally {
    for (const table of ["mp_financial_records", "order_lines", "orders", "carts", "tenant_locations"]) {
      await db.query(`delete from ${table} where tenant_id in ($1,$2)`, [a,b]);
    }
    await db.query("delete from tenants where id in ($1,$2)", [a,b]);
    await db.end();
  }
});
