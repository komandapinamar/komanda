import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { expect, it } from "vitest";

const databaseTest = process.env.DATABASE_TEST_INTEGRATION === "1" ? it : it.skip;

databaseTest.each(["express_retail", "gastronomy"])(
  "keeps Mercado Pago out of cash for old and new %s writers",
  async (preset) => {
    if (!process.env.DATABASE_DIRECT_URL) throw new Error("Missing test database");
    const db = new Client({ connectionString: process.env.DATABASE_DIRECT_URL });
    const tenant = randomUUID();
    await db.connect();
    try {
      await db.query("BEGIN");
      await db.query(
        "INSERT INTO tenants(id,name,slug,normalized_slug,status,preset) VALUES ($1,'Test',$2,$2,'active',$3)",
        [tenant, "test-" + tenant, preset],
      );
      await db.query(
        "INSERT INTO tenant_locations(id,tenant_id,name,timezone,is_primary) VALUES ($1,$1,'Test','UTC',true)",
        [tenant],
      );
      const insert = (ticket: number, source: string, tender: string) => db.query(
        `WITH cart AS (
           INSERT INTO carts(tenant_id,location_id,currency,subtotal,total,expires_at)
           VALUES ($1,$1,'ARS',150,150,now()+interval '1 hour') RETURNING id
         )
         INSERT INTO orders(tenant_id,location_id,cart_id,purchase_number,source,tender,
           payment_status,customer_snapshot,subtotal,total,currency,idempotency_key)
         SELECT $1,$1,id,$2,$3,$4,'paid','{}',150,150,'ARS',id::text FROM cart`,
        [tenant, ticket, source, tender],
      );
      await insert(1, "mercadopago_webhook", "cash");
      await insert(2, "mercadopago_webhook", "mercadopago");
      await insert(3, "admin_direct", "cash");
      await insert(4, "admin_direct", "posnet");
      await insert(5, "storefront_cash", "cash");
      const { rows } = await db.query(
        "SELECT tender FROM v_analytics_orders WHERE tenant_id=$1 ORDER BY purchase_number",
        [tenant],
      );
      expect(rows.map((row) => row.tender)).toEqual(["mercadopago", "mercadopago", "cash", "posnet", "cash"]);

      await db.query("SAVEPOINT reject_mismatch");
      await expect(insert(6, "admin_direct", "mercadopago")).rejects.toMatchObject({
        code: "23514", constraint: "orders_mercadopago_tender_check",
      });
      await db.query("ROLLBACK TO SAVEPOINT reject_mismatch");
      await expect(db.query(
        "UPDATE orders SET tender='cash' WHERE tenant_id=$1 AND purchase_number=1",
        [tenant],
      )).rejects.toMatchObject({ code: "23514", constraint: "orders_mercadopago_tender_check" });
    } finally {
      await db.query("ROLLBACK");
      await db.end();
    }
  },
);
