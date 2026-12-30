import { expect, test } from "@playwright/test";
import {
  acceptanceEnabled,
  arrangeTenantPair,
  createCart,
  createDirectOrder,
  createPublishedCatalog,
  setTenantOperational,
} from "./support/acceptance";

test.describe("tenant order dashboard", () => {
  test.skip(
    !acceptanceEnabled,
    "Requires E2E_MULTITENANT_READY=1 and an isolated migrated database.",
  );

  test("operates A/B orders, denies foreign IDs and recovers the event stream", async ({
    page, baseURL,
  }) => {
    const pair = await arrangeTenantPair(page.request, "orders");
    const catalogA = await createPublishedCatalog(page.request, pair.tenantA, "Order A");
    const catalogB = await createPublishedCatalog(page.request, pair.tenantB, "Order B");
    await setTenantOperational(pair.tenantA.id);
    await setTenantOperational(pair.tenantB.id);
    const cartA = await createCart(page.request, pair.tenantA, catalogA.item.id);
    const cartB = await createCart(page.request, pair.tenantB, catalogB.item.id);
    const orderA = await createDirectOrder(
      page.request,
      pair.tenantA,
      cartA.id,
      "Cliente A",
    );
    const orderB = await createDirectOrder(
      page.request,
      pair.tenantB,
      cartB.id,
      "Cliente B",
    );

    const foreign = await page.request.get(
      `/api/v1/tenants/${pair.tenantA.id}/orders/${orderB.id}`,
    );
    expect(foreign.status()).toBe(404);

    const ordersPath = `/api/v1/tenants/${pair.tenantA.id}/orders`;
    const initial = await page.request.get(ordersPath + "?snapshot=1");
    expect(initial.status()).toBe(200);
    expect(initial.headers()["cache-control"]).toContain("no-store");
    const snapshot = await initial.json();
    expect(snapshot.eventCursor).toMatch(/^[1-9]\d*$/);
    expect(snapshot.data.map((order: { id: string }) => order.id)).toEqual([orderA.id]);
    const detailReads: string[] = [];
    page.on("request", (request) => {
      const path = new URL(request.url()).pathname;
      if (request.method() === "GET" && path === ordersPath + "/" + orderA.id) {
        detailReads.push(path);
      }
    });
    const subscribed = page.waitForRequest((request) => {
      const url = new URL(request.url());
      return url.pathname === ordersPath + "/events" && url.searchParams.get("cursor") === snapshot.eventCursor;
    });
    const closeTour = page.getByRole("dialog").getByRole("button", { name: "Cerrar", exact: true });
    await page.addLocatorHandler(closeTour, () => closeTour.click());
    await page.goto(`/admin/businesses/${pair.tenantA.slug}/orders`);
    await subscribed;
    const destination = new URL("/order", process.env.KOMANDA_PUBLIC_BASE_URL ?? baseURL);
    destination.hostname = pair.tenantA.slug + "." + destination.hostname;
    await expect(page.locator('a[target="_blank"]').filter({ hasText: "Abrir menú" }))
      .toHaveAttribute("href", destination.href);
    await expect(
      page.getByText(`Pedido interno: ${orderA.id}`),
    ).toBeVisible();
    await expect(page.getByText(orderB.id)).toHaveCount(0);
    await expect(page.getByText("Conexion En vivo")).toBeVisible();

    expect(detailReads).toHaveLength(0);
    await page.getByRole("button", { name: "Marcar listo en cocina" }).click();
    await expect(page.getByText("Estado: Listo para entregar")).toBeVisible();
    const current = await page.request.get(
      `/api/v1/tenants/${pair.tenantA.id}/orders/${orderA.id}`,
    );
    const currentOrder = (await current.json()) as { version: number };

    await expect.poll(() => detailReads.length, { timeout: 10_000 }).toBe(1);
    await page.reload();
    await expect(page.getByText("Conexion En vivo")).toBeVisible();
    const transition = await page.request.patch(
      `/api/v1/tenants/${pair.tenantA.id}/orders/${orderA.id}`,
      {
        headers: { "If-Match": String(currentOrder.version) },
        data: { fulfillmentStatus: "delivered" },
      },
    );
    expect(transition.ok()).toBe(true);
    await expect(page.getByText(`Pedido interno: ${orderA.id}`)).toHaveCount(0, { timeout: 10_000 });
    expect(detailReads).toHaveLength(2);
  });
});
