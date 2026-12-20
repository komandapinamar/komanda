import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CollectCashService } from "@/features/orders/application/collect-cash.service";
import { RefundCashService } from "@/features/orders/application/refund-cash.service";
import { PUT as availability } from "@/app/api/v1/integrations/pedidosya/remoteId/[remoteId]/availability/route";
import { POST as dispatch } from "@/app/api/v1/integrations/pedidosya/order/[remoteId]/route";
import { PUT as notify } from "@/app/api/v1/integrations/pedidosya/remoteId/[remoteId]/remoteOrder/[remoteOrderId]/posOrderStatus/route";
import { POST as catalog } from "@/app/api/v1/integrations/pedidosya/catalog/[remoteId]/[requestId]/route";
import { createVerifiedTenantContext } from "@/lib/tenant-context/types";
import { OrderQueryService } from "@/features/orders/application/order-query.service";
import { TransitionOrderService } from "@/features/orders/application/transition-order.service";
import { TenantSettingsService } from "@/features/tenancy/application/tenant-settings.service";
import { checkPedidosYa, runPedidosYaRound } from "@/features/pedidosya/application/worker";
import { syncVendor } from "@/features/pedidosya/application/vendor-sync";
import { dispatchFixture, pluginRequest } from "@/tests/fixtures/pedidosya";
import { assertPedidosYaTestDatabase } from "@/tests/fixtures/pedidosya-database.mjs";

if (process.env.DATABASE_TEST_INTEGRATION === "1") assertPedidosYaTestDatabase(process.env);
const owner = new Pool({ connectionString: process.env.DATABASE_DIRECT_URL, max: 1 });
const secret = randomUUID() + randomUUID();
const tenantId = randomUUID();
const locationId = randomUUID();
const productId = randomUUID();
const categoryId = randomUUID();
const vendor = {
  tenantId,
  locationId,
  remoteId: "pos-1",
  platformRestaurantId: "platform-1",
  chainCode: "komanda-ar",
  flow: "direct",
  printVia: "agent",
  catalog: true,
};
const context = createVerifiedTenantContext({
  tenantId,
  locationId,
  correlationId: randomUUID(),
  source: "administrative",
  actor: { kind: "system", process: "pedidosya-test" },
});
const settings = new TenantSettingsService();
const query = new OrderQueryService();
const calls: { url: string; body?: Record<string, unknown> }[] = [];
let failOnce = false;
let duringCallback: (() => Promise<void>) | undefined;
let forceFailure = false;
let remoteOpen = false;
let changeable = true;

async function receive(input: unknown) {
  const result = await dispatch(await pluginRequest(input, secret), {
    params: Promise.resolve({ remoteId: vendor.remoteId }),
  });
  expect(result.status).toBe(200);
  return (await result.json()).remoteResponse.remoteOrderId as string;
}
async function update(id: string, status: string) {
  const result = await notify(
    await pluginRequest({ status, message: "" }, secret, "middleware", "PUT"),
    {
      params: Promise.resolve({ remoteId: vendor.remoteId, remoteOrderId: id }),
    },
  );
  return result.status;
}
const change = (
  orderId: string,
  expectedVersion: number,
  fulfillmentStatus: string,
  extra: Record<string, unknown> = {},
) =>
  new TransitionOrderService().transition({
    context,
    orderId,
    expectedVersion,
    body: { fulfillmentStatus, ...extra },
  });

async function facts(orderId: string) {
  return (
    await owner.query(
      `select stock_quantity as stock,
    (select count(*)::int from print_jobs where order_id = $2 and status = 'pending') as prints,
    (select count(*)::int from cash_register_movements where order_id = $2) as cash
    from catalog_items where id = $1`,
      [productId, orderId],
    )
  ).rows[0];
}

describe.skipIf(process.env.DATABASE_TEST_INTEGRATION !== "1")(
  "PedidosYa with PostgreSQL and signed plugin requests",
  () => {
    beforeEach(async () => {
      calls.length = 0;
      failOnce = false;
      duringCallback = undefined;
      forceFailure = false;
      remoteOpen = false;
      changeable = true;
      vi.stubEnv("KOMANDA_ENV", "test");
      vi.stubEnv("PEDIDOSYA_VENDORS", JSON.stringify([vendor]));
      vi.stubEnv("PEDIDOSYA_PUBLIC_ORIGIN", "https://komanda.example.test");
      vi.stubEnv("PEDIDOSYA_USERNAME", "fixture");
      vi.stubEnv("PEDIDOSYA_PASSWORD", randomUUID());
      vi.stubEnv("PEDIDOSYA_SECRET", secret);
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string, init: RequestInit) => {
          if (url.endsWith("/v2/login")) {
            expect(init.body).toBeInstanceOf(URLSearchParams);
            return Response.json({
              access_token: "fake-middleware",
              expires_in: 1800,
              token_type: "bearer",
            });
          }
          expect(new Headers(init.headers).get("authorization")).toBe("Bearer fake-middleware");
          expect(init.redirect).toBe("error");
          calls.push({ url, body: init.body && JSON.parse(String(init.body)) });
          if (url.endsWith("/availability")) {
            if (init.method === "GET")
              return Response.json([
                {
                  platformRestaurantId: vendor.platformRestaurantId,
                  platformKey: "PY_AR",
                  changeable,
                  availabilityState: remoteOpen ? "OPEN" : "CLOSED",
                  availabilityStates: ["OPEN", "CLOSED"],
                  closingReasons: ["OTHER"],
                },
              ]);
            remoteOpen = JSON.parse(String(init.body)).availabilityState === "OPEN";
            return new Response(null, { status: 204 });
          }
          if (duringCallback) await duringCallback();
          if (forceFailure) return Response.json({ message: "not confirmed" }, { status: 400 });
          if (failOnce) {
            failOnce = false;
            return Response.json({ currentState: "WAITING_FOR_ACKNOWLEDGEMENT" }, { status: 409 });
          }
          if (url.endsWith("/catalog"))
            return Response.json(
              { catalogImportId: "import-1", status: "submitted" },
              { status: 202 },
            );
          return Response.json({ code: "OK" });
        }),
      );

      await owner.query(
        "insert into tenants(id,name,slug,normalized_slug,status) values ($1,'Demo',$2,$2,'active') on conflict do nothing",
        [tenantId, "demo-" + tenantId],
      );
      await owner.query(
        "insert into tenant_locations(id,tenant_id,name,timezone,is_primary) values ($1,$2,'Centro','America/Argentina/Buenos_Aires',true) on conflict do nothing",
        [locationId, tenantId],
      );
      await owner.query(
        `insert into tenant_settings (tenant_id,printing_enabled,pedidos_ya_enabled,pedidos_ya_markup)
      values ($1,true,true,25) on conflict(tenant_id) do update set pedidos_ya_enabled=true, pedidos_ya_markup=25, pedidos_ya_sync=null`,
        [tenantId],
      );
      await owner.query(
        "insert into catalog_categories(id,tenant_id,name,normalized_name,status) values ($1,$2,'Comida','comida','active') on conflict do nothing",
        [categoryId, tenantId],
      );
      await owner.query(
        `insert into catalog_items(id,tenant_id,category_id,name,normalized_name,status,price,currency,track_stock,stock_quantity)
      values ($1,$2,$3,'Hamburguesa','hamburguesa','active',1000,'ARS',true,5)
      on conflict(id) do update set stock_quantity=5`,
        [productId, tenantId, categoryId],
      );
    });
    afterAll(async () => {
      await owner.end();
    });

    it("deduplicates concurrent dispatches, isolates tenants, accepts, prints once and handles late cancellation", async () => {
      const input = dispatchFixture(productId);
      const [id, duplicate] = await Promise.all([receive(input), receive(input)]);
      expect(duplicate).toBe(id);
      expect(await facts(id)).toEqual({ stock: 5, prints: 0, cash: 0 });
      const first = await query.get(context, id);
      expect(first).toMatchObject({
        fulfillmentStatus: "awaiting_acceptance",
        source: "pedidosya",
        tender: "pedidosya",
        total: "2500.00",
        approvedAt: null,
        pickupPin: null,
        pedidosYa: { shortCode: "45821" },
      });
      expect(first.lines[0]?.options[0]?.name).toBe("Queso");
      expect(JSON.stringify(first)).not.toContain(input.token);
      expect((await query.list({ context, scope: "kitchen" })).data.some((o) => o.id === id)).toBe(
        false,
      );
      const other = createVerifiedTenantContext({ ...context, tenantId: randomUUID() });
      await expect(query.get(other, id)).rejects.toThrow();
      expect(await update(randomUUID(), "ORDER_CANCELLED")).toBe(404);
      await expect(change(id, 1, "ready")).rejects.toThrow();
      const accepted = await change(id, 1, "preparing", { preparationMinutes: 10 });
      expect(accepted.fulfillmentStatus).toBe("preparing");
      expect(calls[0]?.body).toMatchObject({
        status: "order_accepted",
        remoteOrderId: id,
        acceptanceTime: input.delivery.riderPickupTime,
      });
      expect(await facts(id)).toEqual({ stock: 3, prints: 1, cash: 0 });
      await expect(change(id, 1, "preparing")).rejects.toThrow();
      const ready = await change(id, accepted.version, "ready");
      expect(ready.fulfillmentStatus).toBe("ready");
      expect(calls[1]?.url).toBe(input.callbackUrls.orderPreparedUrl);
      expect(await update(id, "COURIER_ARRIVED_AT_VENDOR")).toBe(200);
      expect((await query.get(context, id)).pedidosYa?.courierArrived).toBe(true);
      expect(await update(id, "ORDER_CANCELLED")).toBe(200);
      expect(await update(id, "ORDER_CANCELLED")).toBe(200);
      expect((await query.get(context, id)).fulfillmentStatus).toBe("cancelled");
      expect(await facts(id)).toEqual({ stock: 5, prints: 0, cash: 0 });
      expect(
        (await query.eventsAfter({ context })).filter(
          (e) => e.orderId === id && e.toStatus === "cancelled",
        ),
      ).toHaveLength(1);
    });

    it("requires a valid rejection reason and leaves stock unchanged", async () => {
      const input = dispatchFixture(productId);
      const id = await receive(input);
      await expect(change(id, 1, "cancelled", { reason: "INVALID" })).rejects.toThrow();
      expect((await change(id, 1, "cancelled", { reason: "TOO_BUSY" })).fulfillmentStatus).toBe(
        "cancelled",
      );
      expect(calls[0]?.body).toEqual({ status: "order_rejected", reason: "TOO_BUSY" });
      expect(await facts(id)).toEqual({ stock: 5, prints: 0, cash: 0 });
    });

    it("retries a leased callback and prints only after upstream confirmation", async () => {
      const id = await receive(dispatchFixture(productId));
      failOnce = true;
      const pending = await change(id, 1, "preparing");
      expect(pending.pedidosYa?.pendingAction).toBe("accept");
      expect(await facts(id)).toEqual({ stock: 3, prints: 0, cash: 0 });
      await owner.query("update orders set pedidos_ya_retry_at=now() where id=$1", [id]);
      await Promise.all([runPedidosYaRound(), runPedidosYaRound()]);
      expect(calls.filter((c) => c.body?.status === "order_accepted")).toHaveLength(2);
      expect(await facts(id)).toEqual({ stock: 3, prints: 1, cash: 0 });
      expect(await update(id, "ORDER_PICKED_UP")).toBe(200);
      expect((await query.get(context, id)).fulfillmentStatus).toBe("delivered");
    });

    it("supports indirect pickup with payment at handoff without collecting cash twice", async () => {
      vi.stubEnv("PEDIDOSYA_VENDORS", JSON.stringify([{ ...vendor, flow: "indirect" }]));
      const input = dispatchFixture(productId);
      input.payment.status = "pending";
      input.expeditionType = "pickup";
      const id = await receive(input);
      expect((await query.list({ context, scope: "kitchen" })).data.some((o) => o.id === id)).toBe(
        true,
      );
      const ready = await change(id, 1, "ready");
      expect(calls).toHaveLength(0);
      const delivered = await change(id, ready.version, "delivered");
      expect(delivered.fulfillmentStatus).toBe("delivered");
      expect(calls[0]?.body).toEqual({ status: "order_picked_up" });
      expect(await facts(id)).toEqual({ stock: 3, prints: 1, cash: 0 });
    });

    it("preflights an active mapping without sending data, changing preferences or leaking credentials", async () => {
      const before = await settings.get(context);
      const result = await checkPedidosYa(false);
      expect(result).toMatchObject({
        environment: "staging",
        login: false,
        locations: [{ enabled: true, markup: 25, products: 1, flow: "direct", printVia: "agent" }],
      });
      expect(JSON.stringify(result)).not.toContain(secret);
      expect(vi.mocked(fetch)).not.toHaveBeenCalled();
      expect(await settings.get(context)).toEqual(before);
      vi.stubEnv("PEDIDOSYA_VENDORS", JSON.stringify([{ ...vendor, locationId: randomUUID() }]));
      await expect(checkPedidosYa(false)).rejects.toThrow("sede 1");
    });

    it("rejects unknown, mismatched or unsafe requests before creating orders", async () => {
      const fixture = dispatchFixture(productId);
      const unsafe = dispatchFixture(productId);
      unsafe.callbackUrls.orderAcceptedUrl =
        "https://other.example.test/v2/order/status/" + unsafe.token;
      const mismatch = dispatchFixture(productId);
      mismatch.callbackUrls.orderRejectedUrl = fixture.callbackUrls.orderRejectedUrl;
      const send = async (request: Request, remoteId = vendor.remoteId) =>
        (
          await dispatch(request, {
            params: Promise.resolve({ remoteId }),
          })
        ).status;
      const count = async () =>
        (await owner.query("select count(*) from orders where tenant_id=$1", [tenantId])).rows[0]
          .count;
      const initial = await count();
      expect(await send(await pluginRequest(fixture, secret, "other"))).toBe(401);
      expect(await send(await pluginRequest(fixture, secret), "unknown")).toBe(400);
      for (const input of [
        unsafe,
        mismatch,
        dispatchFixture(productId, "wrong-platform"),
        { ...fixture, callbackUrls: {} },
        { ...fixture, customer: { firstName: "x".repeat(1_100_000) } },
      ]) {
        expect(await send(await pluginRequest(input, secret))).toBe(400);
      }
      vi.stubEnv("PEDIDOSYA_VENDORS", JSON.stringify([{ ...vendor, locationId: randomUUID() }]));
      expect(await send(await pluginRequest(fixture, secret))).toBe(400);
      vi.stubEnv("PEDIDOSYA_SECRET", "");
      expect(await send(await pluginRequest(fixture, secret))).toBe(401);
      expect(await count()).toEqual(initial);
      expect(calls).toEqual([]);
    });

    it("protects stock from shortages, remote errors and a cancellation during acceptance", async () => {
      const id = await receive(dispatchFixture(productId));
      await owner.query("update catalog_items set stock_quantity=1 where id=$1", [productId]);
      await expect(change(id, 1, "preparing")).rejects.toThrow("INSUFFICIENT_STOCK");
      expect(calls).toEqual([]);
      await owner.query("update catalog_items set stock_quantity=5 where id=$1", [productId]);
      forceFailure = true;
      const failed = await change(id, 1, "preparing");
      expect(failed.fulfillmentStatus).toBe("awaiting_acceptance");
      expect(failed.pedidosYa?.syncError).toBe("not_confirmed");
      expect(await facts(id)).toEqual({ stock: 5, prints: 0, cash: 0 });
      forceFailure = false;
      duringCallback = async () => {
        await update(id, "ORDER_CANCELLED");
      };
      const cancelled = await change(id, failed.version, "preparing");
      expect(cancelled.fulfillmentStatus).toBe("cancelled");
      expect(await facts(id)).toEqual({ stock: 5, prints: 0, cash: 0 });
    });

    it("expires unanswered direct orders without preparing or printing them", async () => {
      const input = dispatchFixture(productId);
      input.expiryDate = new Date(Date.now() - 1000).toISOString();
      const id = await receive(input);
      await expect(change(id, 1, "preparing")).rejects.toThrow();
      await runPedidosYaRound();
      expect((await query.get(context, id)).fulfillmentStatus).toBe("cancelled");
      expect(await facts(id)).toEqual({ stock: 5, prints: 0, cash: 0 });
      expect(calls.some((c) => c.body?.status === "order_accepted")).toBe(false);
    });

    it("keeps test orders out of kitchen, tickets, inventory and the local register", async () => {
      const input = dispatchFixture(productId);
      input.test = true;
      const id = await receive(input);
      await change(id, 1, "preparing");
      expect((await query.list({ context, scope: "kitchen" })).data.some((o) => o.id === id)).toBe(
        false,
      );
      const user = createVerifiedTenantContext({
        ...context,
        actor: { kind: "user", userId: randomUUID(), role: "owner", membershipId: randomUUID() },
      });
      const request = { context: user, orderId: id, idempotencyKey: randomUUID() };
      await expect(
        new CollectCashService().collect({ ...request, body: { authMethod: "account_auth" } }),
      ).rejects.toThrow("PedidosYa");
      await expect(
        new RefundCashService().refund({ ...request, body: { reason: "Cancelado" } }),
      ).rejects.toThrow("PedidosYa");
      expect(await facts(id)).toEqual({ stock: 5, prints: 0, cash: 0 });
    });

    it("preserves vendor delivery details, tolerates unknown codes and never prints twice through Desktop and POS", async () => {
      vi.stubEnv(
        "PEDIDOSYA_VENDORS",
        JSON.stringify([{ ...vendor, flow: "indirect", printVia: "pos" }]),
      );
      const input = dispatchFixture(randomUUID());
      const id = await receive({
        ...input,
        customer: { ...input.customer, mobilePhone: "+54 111" },
        delivery: {
          riderPickupTime: null,
          expectedDeliveryTime: input.delivery.riderPickupTime,
          address: { street: "Calle", number: "3", city: "Pinamar" },
        },
      });
      const order = await query.get(context, id);
      expect(order).toMatchObject({
        source: "pedidosya",
        fulfillmentStatus: "preparing",
        customer: { phone: "+54 111" },
        pedidosYa: { delivery: "vendor", address: "Calle 3, Pinamar", stockWarning: true },
      });
      expect(order.lines[0]?.sourceItemId).toBeNull();
      expect(await facts(id)).toEqual({ stock: 5, prints: 0, cash: 0 });
    });

    it("opens only after the menu is confirmed, respects platform restrictions and orders closure notifications", async () => {
      vi.stubEnv(
        "PEDIDOSYA_VENDORS",
        JSON.stringify([{ ...vendor, availability: true, platformKey: "PY_AR" }]),
      );
      const before = await settings.get(context);
      remoteOpen = true;
      const off = await settings.update(context, before.version, { pedidosYaEnabled: false });
      await runPedidosYaRound();
      expect(remoteOpen).toBe(false);
      expect(calls.at(-1)?.body).toMatchObject({
        availabilityState: "CLOSED",
        closedReason: "OTHER",
      });
      const on = await settings.update(context, off.version, { pedidosYaEnabled: true });
      await runPedidosYaRound();
      expect(remoteOpen).toBe(false);
      const payload = calls.find((c) => c.url.endsWith("/catalog"))?.body;
      const requestId = String(payload?.callbackUrl).split("/").at(-1)!;
      expect(
        (
          await catalog(
            await pluginRequest({ catalogImportId: "import-1", status: "done" }, secret),
            { params: Promise.resolve({ remoteId: vendor.remoteId, requestId }) },
          )
        ).status,
      ).toBe(200);
      changeable = false;
      await runPedidosYaRound();
      expect((await settings.get(context)).pedidosYaChannel?.storeStatus).toBe("failed");
      changeable = true;
      await syncVendor(context, on.version);
      expect(remoteOpen).toBe(true);
      for (const [offset, isClosed] of [
        [0, true],
        [-1000, false],
      ] as const) {
        const result = await availability(
          await pluginRequest(
            {
              timestamp: new Date(Date.now() + offset).toISOString(),
              closures: isClosed
                ? [
                    {
                      start: new Date(Date.now() - 5000).toISOString(),
                      end: null,
                      changeable: false,
                      reason: "OTHER",
                    },
                  ]
                : [],
            },
            secret,
            "middleware",
            "PUT",
          ),
          { params: Promise.resolve({ remoteId: vendor.remoteId }) },
        );
        expect(result.status).toBe(200);
        expect((await settings.get(context)).pedidosYaChannel?.storeStatus).toBe("closed");
      }
    });

    it("confirms the catalog asynchronously, applies markup once and blocks only new orders when disabled", async () => {
      const input = dispatchFixture(productId);
      const id = await receive(input);
      const before = await settings.get(context);
      expect(() => settings.update(context, before.version, { pedidosYaMarkup: 101 })).toThrow();
      const current = await settings.update(context, before.version, { pedidosYaMarkup: 30 });
      await syncVendor(context, current.version);
      const payload = calls[0]?.body;
      expect(payload).toMatchObject({
        vendors: [vendor.remoteId],
        catalog: {
          items: {
            [productId]: { active: true, price: "1300.00" },
          },
        },
      });
      const requestId = String(payload?.callbackUrl).split("/").at(-1)!;
      expect((await settings.get(context)).pedidosYaChannel?.catalogStatus).toBe("submitted");
      for (const status of ["done", "in_progress"]) {
        expect(
          (
            await catalog(await pluginRequest({ catalogImportId: "import-1", status }, secret), {
              params: Promise.resolve({ remoteId: vendor.remoteId, requestId }),
            })
          ).status,
        ).toBe(200);
      }
      expect((await settings.get(context)).pedidosYaChannel?.catalogStatus).toBe("done");
      await settings.update(context, current.version, { pedidosYaEnabled: false });
      expect(await receive(input)).toBe(id);
      expect(
        (
          await dispatch(await pluginRequest(dispatchFixture(productId), secret), {
            params: Promise.resolve({ remoteId: vendor.remoteId }),
          })
        ).status,
      ).toBe(400);
      expect(await update(id, "ORDER_CANCELLED")).toBe(200);
      expect((await query.get(context, id)).fulfillmentStatus).toBe("cancelled");
    });
  },
);
