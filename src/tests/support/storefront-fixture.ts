import { randomUUID } from "node:crypto";
import { Pool } from "pg";

export async function arrangeStorefront({ addons = false } = {}) {
  const url = process.env.DATABASE_DIRECT_URL;
  if (!url || process.env.KOMANDA_ENV !== "test" || process.env.DATABASE_TEST_INTEGRATION !== "1") {
    throw new Error("A migrated, isolated test database is required.");
  }
  const db = new Pool({ connectionString: url });
  const id = randomUUID();
  const slug = "store-" + id.slice(0, 12);
  const item = randomUUID();
  const other = randomUUID();
  const group = randomUUID();
  const option = randomUUID();
  const category = randomUUID();
  const cleanup = async () => {
    const client = await db.connect();
    try {
      await client.query("begin");
      await client.query("set local app.allow_audit_purge = 'on'");
      for (const table of [
        "catalog_search_entries", "public_search_tenants", "storefront_item_events",
        "storefront_sessions", "order_events", "order_line_options", "order_lines",
        "orders", "cart_line_options", "cart_lines", "carts", "idempotency_records",
        "outbox_events", "audit_events", "tenant_counters", "item_addon_groups",
        "addon_options", "addon_groups", "combo_items", "catalog_combos",
        "catalog_items", "catalog_categories", "media_assets", "tenant_settings", "tenant_locations",
      ]) {
        await client.query(`delete from ${table} where tenant_id=$1`, [id]);
      }
      await client.query("delete from tenants where id=$1", [id]);
      await client.query("commit");
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
      await db.end();
    }
  };
  try {
    await db.query(
      "insert into tenants(id,name,slug,normalized_slug,status) values ($1,'Café Central',$2,$2,'active')",
      [id, slug],
    );
    await db.query(
      `insert into tenant_locations(id,tenant_id,name,timezone,is_primary,address)
       values ($1,$1,'Local','America/Argentina/Buenos_Aires',true,
         '{"lat":-37.1075,"lng":-56.8614,"formattedAddress":"Calle 1"}')`, [id],
    );
    await db.query("insert into tenant_settings(tenant_id,sales_enabled) values($1,true)", [id]);
    await db.query(
      `insert into catalog_categories(id,tenant_id,name,normalized_name,status)
       values ($1,$2,'Cafetería','cafeteria','active')`, [category, id],
    );
    await db.query(
      `insert into catalog_items(id,tenant_id,category_id,name,normalized_name,price,currency,status,sort_order,version)
       values ($1,$2,$3,'Café','cafe',100,'ARS','active',1,1),
              ($4,$2,$3,'Té','te',80,'ARS','active',2,5)`, [item, id, category, other],
    );
    if (addons) {
      await db.query(
        "insert into addon_groups(id,tenant_id,name,max_selected,status) values ($1,$2,'Extras',1,'active')",
        [group, id],
      );
      await db.query("insert into addon_options(id,tenant_id,group_id,name,price_delta) values ($1,$2,$3,'Leche',5)",
        [option, id, group]);
      await db.query("insert into item_addon_groups(tenant_id,item_id,addon_group_id) values ($1,$2,$3)",
        [id, item, group]);
    }
    return { id, slug, category, item, other, option, group, db, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
