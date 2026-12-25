import { expect, test } from "@playwright/test";
import { acceptanceEnabled, arrangeTenantPair, createPublishedCatalog } from "./support/acceptance";

test.skip(!acceptanceEnabled, "Requires an isolated multitenant acceptance database.");

test("reorders categories and items, rejecting stale, partial and foreign orders", async ({ page }) => {
  test.slow();
  const request = page.request;
  const { tenantA, tenantB } = await arrangeTenantPair(request, "reorder");
  const a = await createPublishedCatalog(request, tenantA, "A");
  const b = await createPublishedCatalog(request, tenantA, "B");
  const foreign = await createPublishedCatalog(request, tenantB, "Otro");
  const catalog = `/api/v1/tenants/${tenantA.id}/catalog`;
  const create = await request.post(`${catalog}/items`, { data: {
    categoryId: a.category.id, name: "Segundo", price: "200.00", currency: "ARS", status: "active", sortOrder: 1,
  } });
  expect(create.ok()).toBeTruthy();
  const second = await create.json();
  const reorder = (entries: { id: string; version: number }[]) =>
    request.post(`${catalog}/reorder`, { data: { entries: entries.map(({ id, version }) => ({ id, version })) } });
  expect((await reorder([a.category, a.category])).status()).toBe(422);
  expect((await reorder([b.category])).status()).toBe(409);
  expect((await reorder([foreign.category, a.category])).status()).toBe(409);

  await page.setViewportSize({ width: 1536, height: 960 });
  await page.goto(`/admin/businesses/${tenantA.slug}/catalog`);
  await page.locator("dialog[open]").getByRole("button", { name: "Cerrar" }).click();
  const handle = (name: string) => page.getByRole("button", { name: `Mover ${name}`, exact: true });
  const save = () => page.waitForResponse(response => response.url().endsWith("/catalog/reorder"), { timeout: 12000 });
  async function drag(from: string, to: string) {
    const source = await handle(from).boundingBox();
    const destination = await handle(to).boundingBox();
    if (!source || !destination) throw new Error("Missing drag handle");
    await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
    await page.mouse.down();
    await page.mouse.move(destination.x + destination.width / 2, destination.y + destination.height / 2, { steps: 18 });
    await page.mouse.up();
  }
  await expect(handle("categoría Categoría B")).toBeEnabled();
  const categorySave = save();
  await drag("categoría Categoría B", "categoría Categoría A");
  expect((await categorySave).ok()).toBeTruthy();
  await expect(page.getByText("Orden guardado.")).toBeVisible();
  expect((await reorder([a.category, b.category])).status()).toBe(409);
  await expect(handle("producto Segundo")).toBeEnabled();
  const productSave = save();
  await drag("producto Segundo", "producto Producto A");
  expect((await productSave).ok()).toBeTruthy();

  await page.reload();
  await expect(page.getByRole("button", { name: /^Mover categoría/ }).first()).toHaveAccessibleName("Mover categoría Categoría B");
  await page.getByRole("button", { name: "Categoría A", exact: true }).click();
  await expect(page.getByRole("article").first()).toContainText("Segundo");
  const result = await request.get(`/api/v1/storefronts/${tenantA.slug}/catalog`);
  expect(result.ok()).toBeTruthy();
  const { categories } = await result.json();
  expect(categories.map((row: { id: string }) => row.id)).toEqual([b.category.id, a.category.id]);
  expect(categories[1].items.map((row: { id: string }) => row.id)).toEqual([second.id, a.item.id]);

  await expect(handle("producto Segundo")).toBeEnabled();
  const keyboardSave = save();
  const grip = handle("producto Segundo");
  await grip.focus();
  await page.keyboard.press("Space");
  await expect(grip).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Space");
  expect((await keyboardSave).ok()).toBeTruthy();
  await expect(page.getByRole("article").first()).toContainText("Producto A");
});
