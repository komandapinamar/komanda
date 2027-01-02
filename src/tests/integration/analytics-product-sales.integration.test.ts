import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { expect, it, vi } from "vitest";
import { GET } from "@/app/api/v1/tenants/[tenantId]/analytics/route";
import { administrativeTenantContext } from "@/features/identity/web/tenant-authority";
import { createVerifiedTenantContext } from "@/lib/tenant-context/types";

vi.mock("@/features/identity/web/tenant-authority", () => ({
  administrativeTenantContext: vi.fn(),
}));

const databaseTest = process.env.DATABASE_TEST_INTEGRATION === "1" ? it : it.skip;

databaseTest("reports every sold product for this location and period without changing the default rankings", async () => {
  if (!process.env.DATABASE_DIRECT_URL) throw new Error("Missing test database");
  const db = new Client({ connectionString: process.env.DATABASE_DIRECT_URL });
  const tenantId = randomUUID(), branch = randomUUID(), item = randomUUID();
  const from = "2026-12-20T03:00:00.000Z", to = "2026-12-21T02:59:59.999Z";
  const report = async (extra = "", role: "owner" | "employee" = "owner") => {
    vi.mocked(administrativeTenantContext).mockResolvedValueOnce(createVerifiedTenantContext({
      tenantId, correlationId: randomUUID(), source: "administrative",
      actor: { kind: "user", userId: randomUUID(), membershipId: randomUUID(), role },
    }));
    const url = `https://kda.ar/api/v1/tenants/${tenantId}/analytics?from=${from}&to=${to}${extra}`;
    return GET(new Request(url), { params: Promise.resolve({ tenantId }) });
  };
  let ticket = 0;
  async function sale(date: string, quantity: number, location = tenantId, payment = "paid", status = "approved") {
    const { rows: [order] } = await db.query(`with cart as (
      insert into carts(tenant_id,location_id,currency,subtotal,total,expires_at)
      values ($1,$2,'ARS',100,100,now()+interval '1 hour') returning id
    ) insert into orders(tenant_id,location_id,cart_id,purchase_number,source,
      payment_status,fulfillment_status,customer_snapshot,subtotal,total,currency,idempotency_key,created_at)
      select $1,$2,id,$3,'admin_direct',$4,$5,'{}',100,100,'ARS',id::text,$6 from cart returning id`,
    [tenantId, location, ++ticket, payment, status, date]);
    await db.query(`insert into order_lines(tenant_id,order_id,source_item_id,name,quantity,unit_price,line_total)
      values ($1,$2,$3,$4,$5,100,$5::integer * 100)`, [tenantId, order.id, item, "Nombre " + ticket, quantity]);
    return order.id;
  }

  await db.connect();
  try {
    await db.query("insert into tenants(id,name,slug,normalized_slug,status) values ($1,'Test',$2,$2,'active')", [tenantId, "test-" + tenantId]);
    await db.query(`insert into tenant_locations(id,tenant_id,name,timezone,is_primary)
      values ($1,$1,'Main','UTC',true),($2,$1,'Branch','UTC',false)`, [tenantId, branch]);
    await db.query("insert into catalog_categories(id,tenant_id,name,normalized_name) values ($1,$1,'Bebidas','bebidas')", [tenantId]);
    await db.query(`insert into catalog_items(id,tenant_id,category_id,name,normalized_name,price,currency)
      values ($1,$2,$2,'Agua','agua',100,'ARS')`, [item, tenantId]);
    const full = "&includeProductSales=true";
    expect((await report(full, "employee")).status).toBe(403);
    expect((await (await report(full)).json()).productSales).toEqual([]);

    const first = await sale(from, 3);
    await sale("2026-12-21T02:59:59.999999Z", 4);
    await sale("2026-12-21T03:00:00Z", 50);
    await sale("2026-12-20T02:59:59Z", 50);
    await sale(from, 50, branch);
    await sale(from, 50, tenantId, "pending");
    await sale(from, 50, tenantId, "paid", "cancelled");
    await db.query(`insert into order_lines(tenant_id,order_id,name,quantity,unit_price,line_total)
      select $1,$2,'Extra ' || n,1,100,100 from generate_series(1,11) n`, [tenantId, first]);

    const original = await (await report()).json();
    expect(original).not.toHaveProperty("productSales");
    expect(original.topProducts.byQuantity).toHaveLength(10);
    const data = await (await report(full)).json();
    expect(data.topProducts.byQuantity).toHaveLength(10);
    expect(data.topProducts.byRevenue).toHaveLength(10);
    expect(data.productSales).toHaveLength(12);
    expect(data.productSales[0]).toMatchObject({
      productName: "Agua", sourceItemId: item, totalQuantity: 7, totalRevenue: "700.00",
    });
    expect((await (await report(full + "&categoryId=" + tenantId)).json()).productSales).toEqual([data.productSales[0]]);
    expect((await (await report(full + "&source=mercadopago_webhook")).json()).productSales).toEqual([]);
    await db.query(`update tenants set analytics_exclusions =
      '{["2026-12-20 00:00-03","2026-12-20 01:00-03")}' where id=$1`, [tenantId]);
    expect((await (await report(full)).json()).productSales).toEqual([
      expect.objectContaining({ sourceItemId: item, totalQuantity: 4 }),
    ]);
  } finally {
    for (const table of ["order_lines", "orders", "carts", "catalog_items", "catalog_categories", "tenant_locations"]) {
      await db.query(`delete from ${table} where tenant_id=$1`, [tenantId]);
    }
    await db.query("delete from tenants where id=$1", [tenantId]);
    await db.end();
  }
});
