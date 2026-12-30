import { expect, test } from "@playwright/test";
import {
  acceptanceEnabled,
  ageKitchenOrders,
  arrangeTenantPair,
  createCart,
  createDirectOrder,
  createPublishedCatalog,
  setTenantOperational,
} from "./support/acceptance";

test("Reels updates kitchen badges in place and clears them offline without losing the cart", async ({ page }) => {
  test.skip(!acceptanceEnabled, "Requires an isolated multitenant acceptance database.");
  test.slow();
  const { tenantA } = await arrangeTenantPair(page.request, "reels-kitchen");
  const { item } = await createPublishedCatalog(page.request, tenantA, "Café");
  await createPublishedCatalog(page.request, tenantA, "Pizza");
  await setTenantOperational(tenantA.id, { menuTheme: "reels" });

  async function order() {
    const cart = await createCart(page.request, tenantA, item.id);
    return createDirectOrder(page.request, tenantA, cart.id, "Test");
  }

  for (let i = 0; i < 3; i++) {
    const ticket = await order();
    const ready = await page.request.patch(`/api/v1/tenants/${tenantA.id}/orders/${ticket.id}`, {
      headers: { "If-Match": String(ticket.version) },
      data: { fulfillmentStatus: "ready" },
    });
    expect(ready.ok()).toBe(true);
  }

  await page.setExtraHTTPHeaders({ "x-forwarded-host": `${tenantA.slug}.localhost:3000` });
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/order");
  const menu = page.getByTestId("reels-menu-view").filter({ visible: true });
  const reel = menu.locator(`[data-item-id="${item.id}"]`);
  const badge = reel.getByTestId("reel-kitchen-pace");
  await expect(badge).toHaveText("Sale rápido", { timeout: 15_000 });
  await expect(menu.getByTestId("reel-kitchen-pace")).toHaveCount(1);
  await reel.getByTestId("action-btn-add").click();
  const cart = menu.getByTestId("floating-cart-bar");
  await expect(cart).toBeVisible();

  const waiting = [await order(), await order()];
  await ageKitchenOrders(tenantA.id, waiting.map(ticket => ticket.id));
  await expect(badge).toHaveText("Con demora", { timeout: 15_000 });
  for (const [width, height] of [[320, 568], [393, 659], [852, 393], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await expect(badge).toBeInViewport({ ratio: 0.99 });
    await expect(cart).toBeInViewport({ ratio: 0.99 });
    await expect(reel.getByTestId("action-cart-badge")).toHaveText("1");
  }

  await page.context().setOffline(true);
  await expect(badge).toHaveCount(0);
  await page.context().setOffline(false);
  await expect(badge).toHaveText("Con demora", { timeout: 15_000 });
  await expect(reel.getByTestId("action-cart-badge")).toHaveText("1");
});
