import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { GET as subscribe } from "@/app/api/v1/tenants/[tenantId]/orders/events/route";
import { withTenantTransaction } from "@/db/tenant-transaction";
import { CartService } from "@/features/cart/application/cart.service";
import { administrativeTenantContext } from "@/features/identity/web/tenant-authority";
import { CreateCashOrderService } from "@/features/orders/application/create-cash-order.service";
import { OrderQueryService } from "@/features/orders/application/order-query.service";
import { OrderRepository } from "@/features/orders/infrastructure/order.repository";
import { createVerifiedTenantContext } from "@/lib/tenant-context/types";
import { arrangeStorefront } from "../support/storefront-fixture";

vi.mock("@/features/identity/web/tenant-authority", () => ({
  administrativeTenantContext: vi.fn(),
}));

const databaseTest = process.env.DATABASE_TEST_INTEGRATION === "1" ? it : it.skip;

databaseTest("reads 50 complete orders in three selects and catches both sides of the snapshot boundary", async () => {
  const { id, slug, db, item, cleanup } = await arrangeStorefront();
  const context = createVerifiedTenantContext({
    tenantId: id, correlationId: randomUUID(), source: "administrative",
    actor: { kind: "user", role: "owner", userId: randomUUID(), membershipId: randomUUID() },
  });
  vi.mocked(administrativeTenantContext).mockResolvedValue(context);
  const service = new OrderQueryService();
  const sale = async () => {
    const cart = await new CartService().create(slug, {
      lines: [{ kind: "item", resourceId: item, quantity: 1 }],
    }, randomUUID());
    return new CreateCashOrderService().create({
      tenantSlug: slug, cartId: cart.id, idempotencyKey: randomUUID(),
      body: { customer: { name: "Cliente" }, cartVersion: cart.version },
    });
  };
  const readEvent = async (cursor: string, lastId?: string) => {
    const controller = new AbortController();
    try {
      const request = new Request("https://kda.ar/api/v1/tenants/" + id + "/orders/events?cursor=" + cursor, {
        signal: controller.signal,
        headers: lastId ? { "Last-Event-ID": lastId } : {},
      });
      const response = await subscribe(request, { params: Promise.resolve({ tenantId: id }) });
      expect(response.status).toBe(200);
      const reader = response.body!.getReader();
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) throw new Error("SSE ended before sending an event.");
        const message = new TextDecoder().decode(chunk.value);
        if (message.includes("event: ")) return message;
      }
    } finally {
      controller.abort();
    }
  };
  try {
    await db.query(`with carts_created as (
      insert into carts(tenant_id,location_id,currency,subtotal,total,expires_at)
      select $1,$1,'ARS',105,105,now()+interval '1 hour' from generate_series(1,50) returning id
    ), orders_created as (
      insert into orders(tenant_id,location_id,cart_id,purchase_number,source,payment_status,
        customer_snapshot,subtotal,total,currency,idempotency_key)
      select $1,$1,id,100+row_number() over (), 'admin_direct','paid','{}',105,105,'ARS',id::text
      from carts_created returning id
    ), lines_created as (
      insert into order_lines(tenant_id,order_id,name,quantity,unit_price,line_total)
      select $1,id,'Café',1,105,105 from orders_created returning id
    )
    insert into order_line_options(tenant_id,order_line_id,name,price_delta)
    select $1,id,'Leche',5 from lines_created`, [id]);
    await withTenantTransaction(context, async (tx) => {
      const select = vi.spyOn(tx, "select");
      const page = await new OrderRepository(tx, context).list({});
      expect(page.data).toHaveLength(50);
      expect(select).toHaveBeenCalledTimes(3);
      for (const order of page.data) {
        expect(order.tenantId).toBe(id);
        expect(order.lines[0].options[0].name).toBe("Leche");
      }
    });

    const head = OrderRepository.prototype.currentEventSequence;
    let concurrentSale!: string;
    vi.spyOn(OrderRepository.prototype, "currentEventSequence")
      .mockImplementationOnce(async function (this: OrderRepository) {
        const cursor = await head.call(this);
        concurrentSale = (await sale()).orderId;
        return cursor;
      });
    const page = await service.snapshot(context);
    expect(page.eventCursor).toBe("0");
    expect(page.data.some((order) => order.id === concurrentSale)).toBe(false);

    const nextSale = await sale();
    const events = await service.eventsAfter({ context, lastEventId: page.eventCursor });
    expect(events.map((event) => event.orderId)).toEqual([concurrentSale, nextSale.orderId]);
    expect(await readEvent(page.eventCursor)).toContain(concurrentSale);
    expect(await readEvent(page.eventCursor, events[0].sequence)).toContain(nextSale.orderId);
    expect((await service.snapshot(context)).eventCursor).toBe("2");

    await db.query("delete from order_events where tenant_id=$1", [id]);
    expect(await readEvent("1")).toContain('"reason":"gap"');
  } finally {
    vi.restoreAllMocks();
    await cleanup();
  }
});
