import { expect, test, type Locator } from "@playwright/test";
import {
  acceptanceEnabled,
  arrangeTenantPair,
  createPublishedCatalog,
  setTenantOperational,
} from "./support/acceptance";

test.use({ hasTouch: true });

async function expectActivePill(pill: Locator, position: "left" | "center") {
  await expect(pill).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => pill.evaluate((node, alignment) => {
    const rect = node.getBoundingClientRect();
    const strip = node.parentElement!.getBoundingClientRect();
    return Math.abs(alignment === "left"
      ? rect.left - strip.left
      : (rect.left + rect.right - strip.left - strip.right) / 2);
  }, position)).toBeLessThanOrEqual(1);
}

test("Reels keeps the selected dish and touch controls in view across resizes", async ({ page }) => {
  test.skip(!acceptanceEnabled, "Requires an isolated multitenant acceptance database.");
  const { tenantA } = await arrangeTenantPair(page.request, "reels");
  for (const name of ["Pizzas", "Hamburguesas", "Especiales para compartir"]) {
    await createPublishedCatalog(page.request, tenantA, name);
  }
  await setTenantOperational(tenantA.id, { menuTheme: "reels" });
  await page.setExtraHTTPHeaders({ "x-forwarded-host": `${tenantA.slug}.localhost:3000` });
  await page.setViewportSize({ width: 393, height: 659 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/order");

  // Next can retain a hidden copy of the streamed menu during hydration.
  const menu = page.getByTestId("reels-menu-view").filter({ visible: true });
  const pills = menu.getByTestId("reels-category-nav").getByRole("button");
  await expectActivePill(pills.first(), "left");
  const reels = menu.getByTestId("reel-item");
  const item = reels.nth(1);
  await item.evaluate((node) => node.scrollIntoView({ behavior: "instant", block: "start" }));
  const category = pills.nth(1);
  await expectActivePill(category, "center");
  const add = item.getByTestId("action-btn-add");
  const bar = menu.getByTestId("floating-cart-bar");
  await add.tap();
  await expect(bar).toBeVisible();
  await expect(bar).toContainText("Ver pedido");

  for (const [width, height] of [[393, 659], [852, 393], [320, 568], [768, 1024], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await expect(item).toBeInViewport({ ratio: 0.99 });
    await expectActivePill(category, "center");
    for (const control of [menu.getByTestId("reels-view-list-btn"), category, add, bar]) {
      await expect(control).toBeInViewport({ ratio: 0.99 });
      const box = (await control.boundingBox())!;
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
    const action = (await add.boundingBox())!;
    const cart = (await bar.boundingBox())!;
    expect(action.y + action.height <= cart.y || action.x + action.width <= cart.x).toBe(true);
    expect(await bar.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  }

  await pills.last().tap();
  await expectActivePill(pills.last(), "center");
  await expect(reels.last()).toBeInViewport({ ratio: 0.99 });

  await page.emulateMedia({ reducedMotion: "no-preference" });
  const selectionChanges = await pills.first().evaluateHandle((pill) => {
    let changes = 0;
    const observer = new MutationObserver((records) => { changes += records.length; });
    observer.observe(pill, { attributeFilter: ["aria-pressed"] });
    return () => {
      observer.disconnect();
      return changes;
    };
  });
  await pills.first().tap();
  await expect(reels.first()).toBeInViewport({ ratio: 0.99 });
  await expectActivePill(pills.first(), "left");
  expect(await selectionChanges.evaluate((read) => read())).toBe(1);

  await item.evaluate((node) => node.scrollIntoView({ behavior: "instant", block: "start" }));
  await expectActivePill(category, "center");

  await bar.tap();
  await expect(menu.getByTestId("cart-ticket")).toBeInViewport();
});
