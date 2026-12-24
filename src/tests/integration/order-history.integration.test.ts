import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { expect, it } from "vitest";
import { createVerifiedTenantContext } from "@/lib/tenant-context/types";
import { OrderQueryService } from "@/features/orders/application/order-query.service";
import { TransitionOrderService } from "@/features/orders/application/transition-order.service";
import { OrderConflictError, OrderNotFoundError } from "@/features/orders/application/order-errors";

const databaseTest = process.env.DATABASE_TEST_INTEGRATION === "1" ? it : it.skip;

databaseTest("reverts real order transitions once, with tenant isolation, audit and no financial side effects", async () => {
  if (!process.env.DATABASE_DIRECT_URL) throw new Error("Missing test database");
  const db = new Client({ connectionString: process.env.DATABASE_DIRECT_URL });
  const contextFor = () => createVerifiedTenantContext({
    tenantId: randomUUID(), correlationId: randomUUID(), source: "administrative",
    actor: { kind: "user", role: "owner", userId: randomUUID(), membershipId: randomUUID() },
  });
  const a = contextFor(), b = contextFor();
  const query = new OrderQueryService();
  const service = new TransitionOrderService();
  const history = (search = "") => query.history(a, new URLSearchParams(search));
  await db.connect();
  try {
    for (const { tenantId, actor } of [a, b]) {
      if (actor.kind !== "user") throw new Error("Expected a user");
      await db.query("insert into tenants (id,name,slug,normalized_slug,status) values ($1,'Test',$2,$2,'active')",
        [tenantId, "history-" + tenantId]);
      await db.query("insert into tenant_locations (id,tenant_id,name,timezone,is_primary) values ($1,$1,'Local','UTC',true)", [tenantId]);
      await db.query("insert into users (id,email,normalized_email,status) values ($1,$2,$2,'active')",
        [actor.userId, actor.userId + "@example.test"]);
      await db.query("insert into tenant_memberships (id,tenant_id,user_id,role) values ($1,$2,$3,'owner')",
        [actor.membershipId, tenantId, actor.userId]);
    }
    await db.query(`with carts_created as (
      insert into carts(tenant_id, location_id, currency, subtotal, total, expires_at)
      select $1,$1,'ARS',150,150,now()+interval '1 hour' from generate_series(1,27) returning id
    ) insert into orders(tenant_id,location_id,cart_id,purchase_number,source,payment_status,customer_snapshot,subtotal,total,currency,idempotency_key)
      select $1,$1,id,row_number() over(),'admin_direct','paid','{"name":"Florencia"}',150,150,'ARS',id::text from carts_created`, [a.tenantId]);
    const first = await history("q=flOREN");
    const second = await query.history(a, new URLSearchParams({ cursor: first.nextCursor! }));
    expect(first.data).toHaveLength(25);
    expect(new Set([...first.data, ...second.data].map(row => row.id)).size).toBe(27);
    expect(second.nextCursor).toBeNull();
    expect((await query.history(b, new URLSearchParams())).data).toEqual([]);
    const [initial] = (await history("q=%237")).data;
    expect(initial).toMatchObject({ purchaseNumber: "7", revert: null });
    const orderId = initial.id;
    const transition = (expectedVersion: number, body: unknown, context = a) =>
      service.transition({ context, orderId, expectedVersion, body });
    await transition(1, { fulfillmentStatus: "ready" });
    const delivered = await transition(2, { fulfillmentStatus: "delivered" });
    expect(delivered.deliveredAt).toBeTruthy();
    const [ticket] = (await history("status=delivered")).data;
    expect(ticket.revert?.toStatus).toBe("ready");
    const undo = { action: "revert", sequence: ticket.revert!.sequence, reason: "Pedido equivocado" };
    await expect(transition(3, undo, b)).rejects.toThrow(OrderNotFoundError);
    await expect(transition(3, { ...undo, sequence: ticket.changes[0].sequence })).rejects.toThrow(OrderConflictError);
    await expect(transition(3, { ...undo, reason: " " })).rejects.toThrow();
    await expect(transition(3, { ...undo, fulfillmentStatus: "approved" })).rejects.toThrow();
    const attempts = await Promise.allSettled([transition(3, undo), transition(3, undo)]);
    expect(attempts.filter(attempt => attempt.status === "fulfilled")).toHaveLength(1);
    expect(attempts.find(attempt => attempt.status === "rejected")?.reason).toBeInstanceOf(OrderConflictError);
    expect(await query.get(a, orderId)).toMatchObject({
      fulfillmentStatus: "ready", version: 4, deliveredAt: null, paymentStatus: "paid", total: "150.00",
    });
    const [ready] = (await history("status=ready")).data;
    expect(ready.changes.at(-1)).toMatchObject({ revertedSequence: undo.sequence, reason: undo.reason });
    expect(ready.revert?.toStatus).toBe("approved");
    await transition(4, { ...undo, sequence: ready.revert!.sequence });
    expect((await history("q=7")).data[0].revert).toBeNull();
    await expect(transition(5, undo)).rejects.toThrow(OrderConflictError);
    const audit = await db.query("select actor_user_id,metadata from audit_events where tenant_id=$1 and action='order.revert'", [a.tenantId]);
    expect(audit.rows).toHaveLength(2);
    expect(audit.rows[0].actor_user_id).toBe(a.actor.kind === "user" && a.actor.userId);
    expect(audit.rows[0].metadata.reason).toBe(undo.reason);
    expect((await db.query("select * from cash_register_movements where order_id=$1", [orderId])).rowCount).toBe(0);
    const outbox = await db.query("select event_type from outbox_events where tenant_id=$1", [a.tenantId]);
    expect(outbox.rows.map(row => row.event_type)).toEqual(Array(4).fill("order.transitioned"));
  } finally {
    try {
      await db.query("set app.allow_audit_purge = 'on'");
      for (const { tenantId, actor } of [a, b]) {
        for (const table of ["audit_events", "outbox_events", "order_events", "orders", "carts", "tenant_counters",
          "public_search_tenants", "tenant_memberships", "tenant_locations"]) {
          await db.query("delete from " + table + " where tenant_id=$1", [tenantId]);
        }
        await db.query("delete from tenants where id=$1", [tenantId]);
        if (actor.kind === "user") await db.query("delete from users where id=$1", [actor.userId]);
      }
    } finally {
      await db.end();
    }
  }
});
