import { expect, test, type Page } from "@playwright/test";
import { acceptanceEnabled, arrangeTenantPair, createOptionMedia, createPublishedCatalog, setTenantOperational } from "./support/acceptance";

test.skip(!acceptanceEnabled, "Requires an isolated multitenant acceptance database.");

async function openCatalog(page: Page) {
  const { tenantA } = await arrangeTenantPair(page.request, "addons");
  await createPublishedCatalog(page.request, tenantA, "Papas");
  await page.goto(`/admin/businesses/${tenantA.slug}/catalog`);
  await page.locator("dialog[open]").getByRole("button", { name: "Cerrar" }).click();
  return tenantA;
}

test("creates, extends and publishes a sauce group and lets customers combine two sauces", async ({ page }) => {
  test.slow();
  const tenant = await openCatalog(page);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Adicionales").click();
  await button("Nuevo grupo").click();
  const editor = page.getByRole("dialog");
  await editor.getByLabel("Nombre del grupo").fill("Salsas");
  await editor.getByLabel("Opción 1", { exact: true }).fill("Alioli");
  await editor.getByRole("button", { name: "Agregar opción" }).click();
  await editor.getByLabel("Opción 2", { exact: true }).fill("Barbacoa");
  await editor.getByLabel("Precio extra").nth(1).fill("150,50");
  await editor.getByLabel("Descripción").nth(1).fill("Ahumada");
  await button("Crear grupo").click();
  const options = page.getByRole("list", { name: "Opciones" });
  await expect(options.getByRole("listitem")).toHaveCount(2, { timeout: 15000 });
  await expect(page.getByText("Opcional · Hasta 2 opciones", { exact: true })).toBeVisible();
  await button("Publicar").click();
  await expect(page.getByText("Publicado", { exact: true })).toBeVisible({ timeout: 15000 });
  await expect(options).toContainText("Barbacoa");

  await button("Agregar opción").click();
  await editor.getByLabel("Opción 3", { exact: true }).fill("Mostaza");
  await expect(editor.getByLabel("Máximo")).toHaveValue("all");
  await editor.getByLabel("Máximo").selectOption("2");
  await button("Guardar cambios").click();
  await expect(options.getByRole("listitem")).toHaveCount(3);
  await expect(options).toContainText("Ahumada");
  await expect(options).toContainText("+$150,50");

  await page.reload();
  await button("Adicionales").click();
  await expect(options.getByRole("listitem")).toHaveCount(3);
  await button("Menú").click();
  await page.getByRole("article").filter({ hasText: "Producto Papas" }).getByRole("button", { name: "Editar" }).click();
  await editor.getByLabel("Salsas").check();
  await button("Guardar producto").click();
  await expect(editor).toHaveCount(0, { timeout: 15000 });

  await setTenantOperational(tenant.id, { menuTheme: "reels" });
  await page.setExtraHTTPHeaders({ "x-forwarded-host": `${tenant.slug}.localhost:3000` });
  await page.goto("/order");
  await page.getByTestId("action-btn-add").first().click();
  const sheet = page.getByTestId("product-modifier-sheet");
  const groups = sheet.getByTestId("modifier-groups");
  await expect(groups).toHaveCSS("overflow-y", "auto");
  await expect(groups).toHaveCSS("scrollbar-width", "none");
  await sheet.getByText("Alioli").click();
  await sheet.getByText("Barbacoa").click();
  const choices = sheet.getByTestId(/^modifier-option-/);
  await expect(choices.filter({ hasText: "Alioli" })).toHaveAttribute("data-selected", "true");
  await expect(choices.filter({ hasText: "Barbacoa" })).toHaveAttribute("data-selected", "true");
  await expect(choices.filter({ hasText: "Mostaza" })).toBeDisabled();
  await page.getByTestId("modifier-confirm-btn").click();
  await page.getByTestId("floating-cart-bar").click();
  await expect(page.getByTestId("cart-ticket")).toContainText("Alioli");
  await expect(page.getByTestId("cart-ticket")).toContainText("Barbacoa");
});

test("extends an existing single-option group and adjusts limits after removing a sauce", async ({ page }) => {
  test.slow();
  const tenant = await openCatalog(page);
  const response = await page.request.post(`/api/v1/tenants/${tenant.id}/catalog/addon-groups`, {
    data: {
      name: "Salsas", status: "active", minSelected: 0, maxSelected: 1,
      options: [{ name: "Criolla", priceDelta: "0.00" }],
    },
  });
  expect(response.ok()).toBe(true);
  await page.reload();
  await page.getByRole("button", { name: "Adicionales" }).click();
  await page.getByRole("button", { name: "Agregar opción" }).click();
  const editor = page.getByRole("dialog");
  await editor.getByLabel("Opción 2", { exact: true }).fill("Chimichurri");
  await editor.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(page.getByText("Opcional · Hasta 2 opciones", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Editar grupo" }).click();
  await editor.getByLabel("Mínimo").selectOption("2");
  await editor.getByRole("button", { name: "Quitar opción 1" }).click();
  await expect(editor.getByLabel("Mínimo")).toHaveValue("1");
  await editor.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(page.getByText("Obligatorio · Elegir 1 opción", { exact: true })).toBeVisible();
  await expect(page.getByRole("list", { name: "Opciones" })).toHaveText("ChimichurriSin cargo");
});

test("keeps the catalog tools usable on mobile and imports CSV as drafts", async ({ page }) => {
  test.slow();
  await openCatalog(page);
  await page.setViewportSize({ width: 360, height: 740 });
  const tools = page.getByLabel("Herramientas del catálogo");
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 740 });
    const menu = await page.getByRole("button", { name: "Menú", exact: true }).boundingBox();
    const combos = await page.getByRole("button", { name: "Combos", exact: true }).boundingBox();
    expect(combos!.y).toBe(menu!.y);
    expect(await tools.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  }
  await tools.getByRole("button", { name: "Editar en planilla" }).click();
  await tools.getByRole("button", { name: "Volver al catálogo" }).click();
  await tools.getByRole("button", { name: "Importar menú" }).click();
  const dialog = page.getByRole("dialog", { name: "Importar menú" });
  await expect(dialog.getByRole("link", { name: "Descargar plantilla CSV" })).toHaveAttribute("download", "plantilla-menu.csv");
  await dialog.getByLabel("Archivo del menú").setInputFiles({
    name: "menu.csv", mimeType: "text/csv", buffer: Buffer.from("Categoría;Producto;Precio\nBebidas;Limonada;1200"),
  });
  await dialog.getByRole("button", { name: "Importar productos" }).click();
  await expect(dialog).toHaveCount(0, { timeout: 15000 });
  await expect(page.getByRole("article").filter({ hasText: "Limonada" })).toContainText("Publicar");
});

test("accepts only ready images of this business and supports removing the photo", async ({ page }) => {
  const { tenantA, tenantB } = await arrangeTenantPair(page.request, "addonphoto");
  const url = `/api/v1/tenants/${tenantA.id}/catalog/addon-groups`;
  const option = (imageAssetId: string | null) => ({ name: "Pesto", priceDelta: "25.00", imageAssetId });
  const create = (imageAssetId: string) => page.request.post(url, {
    data: { name: "Dips", minSelected: 0, maxSelected: 1, status: "active", options: [option(imageAssetId)] },
  });
  for (const invalid of [
    await createOptionMedia(tenantB.id),
    await createOptionMedia(tenantA.id, "video/mp4"),
    await createOptionMedia(tenantA.id, "image/jpeg", "pending"),
  ]) {
    expect((await create(invalid)).status()).toBe(409);
  }
  const imageAssetId = await createOptionMedia(tenantA.id);
  const response = await create(imageAssetId);
  expect(response.status()).toBe(201);
  const group = await response.json();
  const imageUrl = `/api/v1/tenants/${tenantA.id}/media/${imageAssetId}/preview`;
  expect(group.options[0]).toMatchObject({ imageAssetId, imageUrl });
  const removed = await page.request.patch(`${url}/${group.id}`, {
    headers: { "If-Match": String(group.version) }, data: { options: [option(null)] },
  });
  expect(removed.ok()).toBeTruthy();
  expect((await removed.json()).options[0]).toMatchObject({ imageAssetId: null, imageUrl: null });
});
