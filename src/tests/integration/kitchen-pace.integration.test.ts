import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { expect, it } from "vitest";
import { readKitchenPace } from "@/features/orders/application/kitchen-pace.service";
import { PublicTenantService } from "@/features/tenancy/application/public-tenant.service";

const databaseTest = process.env.DATABASE_TEST_INTEGRATION === "1" ? it : it.skip;

databaseTest("uses paid, immediate, attributable orders at the active storefront only", async () => {
  if (!process.env.DATABASE_DIRECT_URL) throw new Error("Missing test database");
  const db = new Client({ connectionString: process.env.DATABASE_DIRECT_URL });
  const a = randomUUID(), b = randomUUID(), branch = randomUUID(), combo = randomUUID();
  const tenants = new PublicTenantService();
  let sequence = 0;

  async function order(options: {
    tenant?: string; location?: string; age?: number; status?: string;
    payment?: string; scheduled?: boolean; combo?: string; readyAgo?: number; collectedAgo?: number;
  } = {}) {
    const { tenant = a, location = tenant, age = 25, status = "approved", payment = "paid" } = options;
    const { rows: [row] } = await db.query(`
      with cart as (
        insert into carts(tenant_id,location_id,currency,subtotal,total,expires_at)
        values ($1,$2,'ARS',100,100,now()+interval '1 hour') returning id
      )
      insert into orders(tenant_id,location_id,cart_id,purchase_number,source,fulfillment_status,
        payment_status,customer_snapshot,subtotal,total,currency,idempotency_key,created_at,approved_at,scheduled_for)
      select $1,$2,id,$3,'admin_direct',$4,$5,'{"name":"Privado"}',100,100,'ARS',id::text,
        now()-$6*interval '1 minute',now()-$6*interval '1 minute',case when $7 then now()+interval '1 hour' end
      from cart returning id`, [tenant, location, ++sequence, status, payment, age, options.scheduled ?? false]);
    await db.query(`
      insert into order_lines(tenant_id,order_id,source_item_id,source_combo_id,name,quantity,unit_price,line_total)
      values ($1,$2,$3,$4,'Plato',2,50,100)`, [tenant, row.id, options.combo ? null : tenant, options.combo ?? null]);
    const transition = (to: string, ago: number) => db.query(`
      insert into order_events(tenant_id,order_id,sequence,event_type,from_status,to_status,occurred_at)
      values ($1,$2,$3,'order.transitioned','approved',$4,now()-$5*interval '1 minute')`,
    [tenant, row.id, ++sequence, to, ago]);
    if (options.collectedAgo !== undefined) await transition("approved", options.collectedAgo);
    if (options.readyAgo !== undefined) await transition("ready", options.readyAgo);
    return row.id;
  }

  await db.connect();
  try {
    for (const tenant of [a, b]) {
      await db.query("insert into tenants(id,name,slug,normalized_slug,status) values ($1,'Test',$2,$2,'active')", [tenant, "pace-" + tenant]);
      await db.query("insert into tenant_settings(tenant_id,menu_theme,sales_enabled) values ($1,'reels',true)", [tenant]);
      await db.query("insert into tenant_locations(id,tenant_id,name,timezone,is_primary) values ($1,$1,'Local','UTC',true)", [tenant]);
      await db.query("insert into catalog_categories(id,tenant_id,name,normalized_name,status) values ($1,$1,'Test','test','active')", [tenant]);
      await db.query(`insert into catalog_items(id,tenant_id,category_id,name,normalized_name,status,price,currency)
        values ($1,$1,$1,'Sopa','sopa','active',100,'ARS')`, [tenant]);
    }
    await db.query("insert into tenant_locations(id,tenant_id,name,timezone) values ($1,$2,'Otro','UTC')", [branch, a]);
    await db.query(`insert into catalog_combos(id,tenant_id,category_id,name,normalized_name,status,price,currency)
      values ($1,$2,$2,'Combo','combo','active',100,'ARS')`, [combo, a]);
    await db.query("insert into combo_items(tenant_id,combo_id,item_id,quantity) values ($1,$2,$1,1)", [a, combo]);

    const tenant = await tenants.resolve("pace-" + a);
    const pace = () => readKitchenPace(tenant, randomUUID());
    await order({ tenant: b });
    await order({ tenant: b });
    await order({ location: branch });
    await order({ payment: "pending" });
    await order({ status: "cancelled" });
    await order({ scheduled: true });
    await order({ age: 130 });
    await order({ status: "ready" }); // no recorded ready timestamp
    const mixed = await order();
    await db.query(`insert into order_lines(tenant_id,order_id,source_combo_id,name,quantity,unit_price,line_total)
      values ($1,$2,$3,'Combo',1,100,100)`, [a, mixed, combo]);
    const repeated = await order({ status: "ready", age: 15, readyAgo: 8 });
    await db.query(`insert into order_lines(tenant_id,order_id,source_item_id,name,quantity,unit_price,line_total)
      values ($1,$2,$1,'Sopa',1,100,100)`, [a, repeated]);
    await order({ status: "delivered", age: 9, readyAgo: 3 });
    expect(await pace()).toEqual({ items: {} });

    await order({ status: "ready", age: 40, collectedAgo: 8, readyAgo: 1 });
    await order({ combo });
    await order({ combo, status: "preparing" });
    expect(await pace()).toEqual({ items: { [a]: "fast", [combo]: "delayed" } });
    expect(await readKitchenPace(await tenants.resolve("pace-" + b), randomUUID()))
      .toEqual({ items: { [b]: "delayed" } });

    await order({ status: "preparing", age: 11, readyAgo: 8 }); // reverted from ready
    expect(await pace()).toEqual({ items: { [combo]: "delayed" } });
    await db.query("update catalog_items set status='archived' where tenant_id=$1", [a]);
    expect(await pace()).toEqual({ items: {} });
    await db.query("update catalog_items set status='active' where tenant_id=$1", [a]);
    await db.query("update tenant_settings set sales_enabled=false where tenant_id=$1", [a]);
    expect(await pace()).toEqual({ items: {} });
    await db.query("update tenant_settings set sales_enabled=true where tenant_id=$1", [a]);
    await db.query("update tenants set status='suspended' where id=$1", [a]);
    expect(await pace()).toEqual({ items: {} });
  } finally {
    try {
      for (const table of ["order_events", "order_lines", "orders", "carts", "combo_items", "catalog_combos",
        "catalog_items", "catalog_categories", "public_search_tenants", "tenant_settings", "tenant_locations"]) {
        await db.query("delete from " + table + " where tenant_id in ($1,$2)", [a, b]);
      }
      await db.query("delete from tenants where id in ($1,$2)", [a, b]);
    } finally {
      await db.end();
    }
  }
});
