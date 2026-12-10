import { expect, test } from "@playwright/test";

for (const width of [320, 360, 390, 640, 1280]) {
  test(`directory header fits and keeps About, the logo and Business at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/");

    const header = page.locator("header");
    const about = header.getByRole("link", { name: "About", exact: true });
    const logo = header.getByRole("link", { name: "Komanda", exact: true });
    const business = header.getByRole("link", { name: "Business", exact: true });
    await expect(header.getByRole("link")).toHaveCount(3);
    await expect(header).toHaveCSS("background-color", "rgb(0, 0, 0)");
    await expect(logo).toHaveAttribute("href", "/");
    await expect(about).toHaveAttribute("href", "/about");
    await expect(business).toHaveAttribute("href", "/login");

    const assertFits = async () => {
      for (const link of [about, logo, business]) {
        await expect(link).toBeVisible();
        const box = (await link.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
      }
      const aboutBox = (await about.boundingBox())!;
      const logoBox = (await logo.boundingBox())!;
      const businessBox = (await business.boundingBox())!;
      expect(aboutBox.x).toBeLessThan(logoBox.x);
      expect(logoBox.x).toBeLessThan(businessBox.x);
      expect(logoBox.x + logoBox.width / 2).toBeCloseTo(width / 2, 0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    };
    await assertFits();
    const originalHeight = (await header.boundingBox())!.height;
    await page.evaluate(() => {
      document.body.style.minHeight = "2000px";
      window.scrollTo({ top: 350, behavior: "instant" });
    });
    expect((await header.boundingBox())!.y).toBeLessThan(0);
    expect((await header.boundingBox())!.height).toBe(originalHeight);
    const border = page.getByTestId("directory-viewport-border");
    await expect(border).toHaveCSS("position", "fixed");
    const borderBox = (await border.boundingBox())!;
    const inset = width < 768 ? 8 : 16;
    await expect(border).toHaveCSS("border-left-width", inset + "px");
    expect(borderBox.x).toBe(0);
    expect(borderBox.y).toBe(0);
    expect(borderBox.width).toBe(width);
  });
}

test("directory preserves its original animated background and content inside a black frame", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("canvas")).toHaveCount(1);
  await expect(page.getByRole("heading", { name: "Pedí, pagá y disfrutá sin filas." })).toBeVisible();
  await expect(page.getByText("Explorá comercios y cartas digitales en vivo.", { exact: false })).toBeVisible();
  await expect(page.getByPlaceholder("Buscá productos, negocios o ubicaciones...")).toBeVisible();
  const heroCards = page.locator("main > section").first().locator(".liquid-glass-card");
  await expect(heroCards).toHaveCount(2);
  for (const card of await heroCards.all()) {
    await expect(card).toHaveCSS("background-color", "rgb(0, 0, 0)");
  }
  for (const card of await page.getByTestId("search-business-card").all()) {
    await expect(card).toHaveCSS("background-color", "rgb(0, 0, 0)");
  }
  const frame = page.locator("main").locator("..");
  await expect(page.getByTestId("directory-viewport-border")).toHaveCSS("border-top-color", "rgb(0, 0, 0)");
  await expect(frame).toHaveCSS("border-top-width", "0px");
  await expect(page.locator('img[src*="directory-restaurant"]')).toHaveCount(0);
  await expect(page.getByText("Algo rico, cerca tuyo.")).toHaveCount(0);
});

test("directory search and clearing still filter the commerce list", async ({ page }) => {
  await page.route("**/api/v1/search?*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ success: true, data: { products: [], businesses: [] } }),
    }),
  );
  await page.goto("/");
  const search = page.getByRole("searchbox", { name: "Buscá productos, negocios o ubicaciones" });
  await search.fill("un producto");
  await expect(page.getByText("0 productos · 0 locales")).toBeVisible();
  await page.getByRole("button", { name: "Limpiar", exact: true }).click();
  await expect(search).toHaveValue("");
});
