import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { expect, it } from "vitest";
import { CreateOrderService } from "@/features/orders/application/create-order.service";
import { OrderConflictError } from "@/features/orders/application/order-errors";
import { OrderQueryService } from "@/features/orders/application/order-query.service";
import { RefundCashService } from "@/features/orders/application/refund-cash.service";
import { createVerifiedTenantContext } from "@/lib/tenant-context/types";

const databaseTest = process.env.DATABASE_TEST_INTEGRATION === "1" ? it : it.skip;

databaseTest.each([
  ["express_retail", "paid", "ready"],
  ["express_retail", "pending", "approved"],
  ["express_retail", "verification_required", "approved"],
  ["gastronomy", "paid", "approved"],
] as const)("creates %s cash orders with payment %s in %s", async (preset, paymentStatus, fulfillmentStatus) => {
  if (!process.env.DATABASE_DIRECT_URL) throw new Error("Missing test database");
  const db = new Client({ connectionString: process.env.DATABASE_DIRECT_URL });
  const tenantId = randomUUID();
  const actor = { kind: "user", role: "employee", userId: randomUUID(), membershipId: randomUUID() } as const;
  const context = createVerifiedTenantContext({
    tenantId, tenantPreset: preset, correlationId: randomUUID(), source: "administrative", actor,
  });
  const service = new CreateOrderService();
  const query = new OrderQueryService();
  const key = randomUUID();
  const checkout = () => service.createDirectFromItems(context, {
    items: [{ kind: "item", resourceId: tenantId, quantity: 2 }],
    tender: "cash", paymentStatus, customer: { name: "Cliente Autoservicio" },
  }, key);
  const movements = async () => (await db.query(
    "select type,amount from cash_register_movements where tenant_id=$1 order by type", [tenantId],
  )).rows;

  await db.connect();
  try {
    await db.query("insert into tenants(id,name,slug,normalized_slug,status,preset) values ($1,'Test',$2,$2,'active',$3)",
      [tenantId, "cash-" + tenantId, preset]);
    await db.query("insert into tenant_locations(id,tenant_id,name,timezone,is_primary) values ($1,$1,'Local','UTC',true)", [tenantId]);
    await db.query("insert into users(id,email,normalized_email,status) values ($1,$2,$2,'active')",
      [actor.userId, actor.userId + "@example.test"]);
    await db.query("insert into tenant_memberships(id,tenant_id,user_id,role) values ($1,$2,$3,$4)",
      [actor.membershipId, tenantId, actor.userId, actor.role]);
    await db.query("insert into catalog_categories(id,tenant_id,name,normalized_name,status) values ($1,$1,'Bebidas','bebidas','active')", [tenantId]);
    await db.query(`insert into catalog_items(id,tenant_id,category_id,name,normalized_name,status,price,currency)
      values ($1,$1,$1,'Agua','agua','active',125.25,'ARS')`, [tenantId]);

    const order = await checkout();
    expect(order).toMatchObject({ fulfillmentStatus, paymentStatus, tender: "cash", total: "250.50", version: 1 });
    expect((await checkout()).id).toBe(order.id);
    const history = () => query.history(context, new URLSearchParams({ q: "#" + order.purchaseNumber }));
    const [row] = (await history()).data;
    expect(row).toMatchObject({ fulfillmentStatus, paymentStatus, revert: null });
    expect(row.changes).toEqual([expect.objectContaining({ fromStatus: null, toStatus: fulfillmentStatus })]);
    const events = await db.query("select payload from outbox_events where tenant_id=$1 and event_type='order.created'", [tenantId]);
    expect(events.rows).toEqual([{ payload: expect.objectContaining({ fulfillmentStatus, paymentStatus }) }]);
    const deposit = { type: "sale_deposit", amount: order.total };
    expect(await movements()).toEqual(paymentStatus === "paid" ? [deposit] : []);
    const kitchen = await query.list({ context, scope: "kitchen" });
    expect(kitchen.data.map(item => item.id)).toEqual(preset === "gastronomy" ? [order.id] : []);
    if (fulfillmentStatus !== "ready") return;

    expect(order.estimatedWaitMinutes).toBe(0);
    expect(order.estimatedReadyAt).toBe(order.createdAt);
    const refund = (expectedVersion: number) => new RefundCashService().refund({
      context, orderId: order.id, expectedVersion, idempotencyKey: order.id, body: { reason: "Venta duplicada" },
    });
    await expect(refund(2)).rejects.toThrow(OrderConflictError);
    expect(await movements()).toEqual([deposit]);
    const first = await refund(order.version);
    expect(first).toMatchObject({ paymentStatus: "refunded", fulfillmentStatus: "cancelled", version: 2 });
    expect(await refund(order.version)).toEqual(first);
    expect(await movements()).toEqual([{ type: "cancellation_withdrawal", amount: order.total }, deposit]);
    expect((await history()).data[0].changes.at(-1)).toMatchObject({
      fromStatus: "ready", toStatus: "cancelled", reason: "Venta duplicada",
    });
  } finally {
    try {
      await db.query("set app.allow_audit_purge = 'on'");
      for (const table of ["audit_events", "outbox_events", "idempotency_records", "order_events", "cash_register_movements",
        "billing_documents", "print_jobs", "order_lines", "orders", "cart_lines", "carts", "catalog_items",
        "catalog_categories", "tenant_counters", "public_search_tenants", "tenant_memberships", "tenant_locations"]) {
        await db.query("delete from " + table + " where tenant_id=$1", [tenantId]);
      }
      await db.query("delete from tenants where id=$1", [tenantId]);
      await db.query("delete from users where id=$1", [actor.userId]);
    } finally {
      await db.end();
    }
  }
});
