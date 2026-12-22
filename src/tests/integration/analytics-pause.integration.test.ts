import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { expect, it, vi } from "vitest";
import { PublicTenantService } from "@/features/tenancy/application/public-tenant.service";
import { AnalyticsService } from "@/features/analytics/application/analytics.service";
import { createVerifiedTenantContext } from "@/lib/tenant-context/types";
import { GET as exportOrders } from "@/app/api/v1/tenants/[tenantId]/analytics/export/route";
import { administrativeTenantContext } from "@/features/identity/web/tenant-authority";

vi.mock("@/features/identity/web/tenant-authority", () => ({
  administrativeTenantContext: vi.fn(),
}));

const databaseTest = process.env.DATABASE_TEST_INTEGRATION === "1" ? it : it.skip;

databaseTest("pauses exclude all channels, cash and menu activity only for this business, including after resume", async () => {
  if (!process.env.DATABASE_DIRECT_URL) throw new Error("Missing test database");
  const db = new Pool({ connectionString: process.env.DATABASE_DIRECT_URL });
  const tenants = new PublicTenantService();
  const service = new AnalyticsService(tenants);
  const a = randomUUID();
  const b = randomUUID();
  const contextFor = (tenantId: string) => createVerifiedTenantContext({
    tenantId, correlationId: randomUUID(), source: "administrative",
    actor: { kind: "user", role: "owner", userId: randomUUID(), membershipId: randomUUID() },
  });
  const context = contextFor(a);
  vi.spyOn(tenants, "resolve").mockResolvedValue({
    id: a, name: "Test", slug: "test", locationId: a, currency: "ARS", preset: "express_retail",
  });
  const session = (sessionKey: string, dwellTimeSeconds: number) =>
    service.recordStorefrontSession("test", { sessionKey, dwellTimeSeconds });
  const batch = (occurredAt?: string) => service.ingestTelemetryBatch("test", {
    sessionId: "menu-test",
    events: [{ itemId: randomUUID(), surface: "classic", eventType: "qualified_view", occurredAt }],
  });
  const movement = (orderId: string | null) => db.query(
    `insert into cash_register_movements(tenant_id,location_id,order_id,type,amount)
     values ($1,$1,$2,'sale_deposit',100)`, [a, orderId],
  );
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
    // A historical MP-only pause must not retroactively remove other channels.
    await sale(a, 8);
    await sale(a, 1, "admin_direct");
    await db.query(`update tenants set mp_analytics_exclusions =
      tstzmultirange(tstzrange(now()-interval '1 hour', now())) where id=$1`, [a]);
    const key = `s_${Date.now()}_demo`;
    expect((await session(key, 7)).id).toBeTruthy();
    expect(await service.setPaused(context, { paused: true })).toEqual({
      analyticsPaused: true, mpAnalyticsPaused: true,
    });
    const pausedTime = new Date().toISOString();
    expect((await session(key, 99)).id).toBeNull();
    expect((await session("during-pause", 50)).id).toBeNull();
    expect((await batch()).count).toBe(0);
    await db.query(`insert into cash_shifts(tenant_id,location_id,opened_by_user_id,opening_balance)
      values ($1,$1,'fixture',1300)`, [a]);
    await movement(null);
    const excluded = await sale(a, 2);
    await service.setPaused(context, { paused: true });
    const excludedCash = await sale(a, 3, "admin_direct");
    await sale(a, 9, "storefront_cash");
    await sale(b, 4);
    const during = await service.getDashboardMetrics({ context });
    expect(during.analyticsPaused).toBe(true);
    expect(during.financial.paidOrdersCount).toBe(1);
    expect(during.financial.cashLedger.movementsCount).toBe(0);
    expect(Number(during.currentCashShift?.expectedCash)).toBe(0);
    expect(during.dwell.totalSessions).toBe(1);
    expect(during.dwell.avgDwellSeconds).toBe(7);
    expect((await service.getDashboardMetrics({ context: contextFor(b) })).financial.paidOrdersCount).toBe(1);
    await service.setPaused(context, { paused: false });
    await sale(a, 5);
    const resumedCash = await sale(a, 7, "admin_direct");
    await movement(resumedCash);
    await movement(excludedCash);
    expect((await batch(pausedTime)).count).toBe(0);
    expect((await batch()).count).toBe(1);
    expect((await session(key, 120)).id).toBeNull();
    expect((await session("after-pause", 11)).id).toBeTruthy();
    await service.setPaused(context, { paused: true });
    await sale(a, 6);
    await service.setPaused(context, { paused: false });
    await db.query(
      `insert into mp_financial_records(tenant_id,location_id,order_id,mp_payment_id,
       gross_amount,fee_amount,net_received_amount,settlement_date)
       values ($1,$1,$2,$3,100,0,100,now())`, [a, excluded, randomUUID()],
    );
    const after = await service.getDashboardMetrics({ context });
    expect(after.analyticsPaused).toBe(false);
    expect(after.financial.paidOrdersCount).toBe(3);
    expect(after.financial.cashLedger.movementsCount).toBe(1);
    expect(Number(after.financial.cashLedger.netCashAmount)).toBe(100);
    expect(after.dwell.totalSessions).toBe(2);
    expect(after.dwell.avgDwellSeconds).toBe(9);
    expect((await db.query("select * from storefront_item_events where tenant_id=$1", [a])).rowCount).toBe(1);
    expect(Number(after.financial.mpWaterfall.grossAmount)).toBe(0);
    expect(after.financial.mpWaterfall.releaseSchedule).toHaveLength(0);
    expect(after.kitchenDelays.pendingOrders).toHaveLength(3);
    const overview = await service.getOverviewMetrics({ context });
    expect(overview.pendingCount).toBe(after.kitchenDelays.pendingOrders.length);
    expect(overview.busiestHour).toBe(after.peakHoursHeatmap.busiestHour);
    expect(overview.weekdayOrders.reduce((a, b) => a + b, 0)).toBe(3);
    expect(overview.financial.totalRevenue).toBe(after.financial.totalRevenue);
    expect(overview.financial.avgOrderValue).toBe(after.financial.avgOrderValue);
    expect(overview.revenueTimeline).toEqual(after.revenueTimeline);
    expect(overview).not.toHaveProperty("promotions");
    expect(after.topProducts.byQuantity).toHaveLength(3);
    expect(after.revenueTimeline.reduce((sum, row) => sum + row.ordersCount, 0)).toBe(3);
    expect(after.tenderBreakdown).toHaveLength(2);
    expect(after.tenderBreakdown).toEqual(expect.arrayContaining([
      expect.objectContaining({ tender: "cash", ordersCount: 2 }),
      expect.objectContaining({ tender: "mercadopago", ordersCount: 1 }),
    ]));
    const online = await service.getDashboardMetrics({ context, filter: { source: "mercadopago_webhook" } });
    expect(online.tenderBreakdown).toEqual([
      expect.objectContaining({ tender: "mercadopago", ordersCount: 1 }),
    ]);
    expect(online.financial.paidOrdersCount).toBe(1);
    expect((await db.query("select * from orders where tenant_id=$1", [a])).rowCount).toBe(8);
    expect((await db.query("select * from v_analytics_order_items where tenant_id=$1", [a])).rowCount).toBe(3);
    // Simulate a historical order without enabling this tender for new sales.
    const legacy = await sale(a, 10, "admin_direct");
    await db.query("update orders set tender='posnet' where tenant_id=$1 and id=$2", [a, legacy]);
    const withLegacy = await service.getDashboardMetrics({ context });
    expect(withLegacy.financial.paidOrdersCount).toBe(4);
    expect(Number(withLegacy.financial.totalRevenue)).toBe(400);
    expect(withLegacy.tenderBreakdown).toEqual(expect.arrayContaining(after.tenderBreakdown));
    expect(withLegacy.tenderBreakdown).toHaveLength(2);
    vi.mocked(administrativeTenantContext).mockResolvedValueOnce(context);
    const csv = await exportOrders(new Request("https://kda.ar/export"), { params: Promise.resolve({ tenantId: a }) });
    expect(csv.status).toBe(200);
    const text = await csv.text();
    expect(text).toContain("item-1");
    expect(text).toContain('"Mercado Pago"');
    expect(text).toContain('"Efectivo"');
    expect(text).toContain("item-7");
    expect(text).not.toMatch(/item-[234689]/);
    expect(text).toContain('"10","Posnet (histórico)","paid","1x item-10"');
    expect(text.split("\n")).toHaveLength(5);
  } finally {
    for (const table of ["storefront_sessions", "storefront_item_events", "cash_register_movements", "cash_shifts",
      "mp_financial_records", "order_lines", "orders", "carts", "tenant_locations"]) {
      await db.query(`delete from ${table} where tenant_id in ($1,$2)`, [a,b]);
    }
    await db.query("delete from tenants where id in ($1,$2)", [a,b]);
    await db.end();
  }
});
