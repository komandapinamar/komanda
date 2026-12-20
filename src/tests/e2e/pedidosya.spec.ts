import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import bcrypt from "bcrypt";
import { Pool } from "pg";
import { dispatchFixture, pluginRequest } from "../fixtures/pedidosya";
import { assertPedidosYaTestDatabase } from "../fixtures/pedidosya-database.mjs";

test("PedidosYa · configura, recibe por SSE, cancela y deshabilita", async ({ page }) => {
  test.skip(
    process.env.KOMANDA_ENV !== "test" || process.env.PEDIDOSYA_E2E !== "1",
    "Usar npm run test:pedidosya:e2e con una base local.",
  );
  assertPedidosYaTestDatabase(process.env);
  test.setTimeout(120_000);
  page.setDefaultTimeout(15_000);
  const dismissTour = page.getByRole("dialog").getByRole("button", { name: "Cerrar", exact: true });
  await page.addLocatorHandler(dismissTour, (button) => button.click());
  const [{ tenantId, locationId, remoteId }] = JSON.parse(process.env.PEDIDOSYA_VENDORS!);
  const secret = process.env.PEDIDOSYA_SECRET!;
  const slug = "pedidosya-" + randomUUID().slice(0, 8);
  const email = slug + "@example.test";
  const password = randomUUID() + "aA1!";
  const itemId = randomUUID();
  const pool = new Pool({ connectionString: process.env.DATABASE_DIRECT_URL, max: 1 });
  try {
    await pool.query(
      "insert into tenants(id,name,slug,normalized_slug,status) values ($1,'Prueba PedidosYa',$2,$2,'active')",
      [tenantId, slug],
    );
    await pool.query(
      "insert into tenant_locations(id,tenant_id,name,timezone,is_primary) values ($1,$2,'Centro','America/Argentina/Buenos_Aires',true)",
      [locationId, tenantId],
    );
    await pool.query("insert into tenant_settings(tenant_id,printing_enabled) values ($1,false)", [
      tenantId,
    ]);
    const user = await pool.query(
      "insert into users(email,normalized_email,password_hash,status,email_verified_at) values ($1,$1,$2,'active',now()) returning id",
      [email, await bcrypt.hash(password, 4)],
    );
    await pool.query(
      "insert into tenant_memberships(tenant_id,user_id,role,status) values ($1,$2,'owner','active')",
      [tenantId, user.rows[0].id],
    );
    const category = await pool.query(
      "insert into catalog_categories(tenant_id,name,normalized_name,status) values ($1,'Comida','comida','active') returning id",
      [tenantId],
    );
    await pool.query(
      "insert into catalog_items(id,tenant_id,category_id,name,normalized_name,status,price,currency) values ($1,$2,$3,'Hamburguesa','hamburguesa','active',1000,'ARS')",
      [itemId, tenantId, category.rows[0].id],
    );
  } finally {
    await pool.end();
  }

  const base = "/admin/businesses/" + slug;
  const plugin = "/api/v1/integrations/pedidosya";
  const request = page.request;
  const signed = await pluginRequest({}, secret);
  const headers = { Authorization: signed.headers.get("authorization")! };
  const receive = () =>
    request.post(plugin + "/order/" + remoteId, {
      headers,
      data: dispatchFixture(itemId),
    });
  expect((await receive()).status()).toBe(400);
  expect(
    (await request.post("/api/v1/auth/sessions", { data: { email, password } })).status(),
  ).toBe(204);
  await page.goto(base + "/settings");
  const toggle = page.getByRole("switch", { name: "Habilitar PedidosYa" });
  const slider = page.getByRole("slider", { name: "Recargo de PedidosYa" });
  const save = page.getByRole("button", { name: "Guardar configuración" });
  await expect(toggle).not.toBeChecked({ timeout: 20_000 });
  await expect(slider).toBeDisabled();
  await toggle.check();
  await slider.press("Home");
  for (let index = 0; index < 25; index++) await slider.press("ArrowRight");
  await expect(slider).toHaveValue("25");
  await page.getByText(/Vista previa · 1 productos?/).click();
  await expect(page.getByText("ARS 1250.00")).toBeVisible();
  await save.click();
  await expect(page.getByText("Configuración guardada.")).toBeVisible();
  await page.reload();
  await expect(slider).toHaveValue("25");
  await page.goto(base + "/orders");
  await expect(page.getByText("Conexion En vivo")).toBeVisible({ timeout: 20_000 });
  const response = await receive();
  expect(response.status()).toBe(200);
  const { remoteResponse } = await response.json();
  const accept = page.getByRole("button", { name: "Aceptar y preparar" });
  await expect(accept).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/PedidosYa #45821/)).toBeVisible();
  await page.getByRole("button", { name: "Rechazar", exact: true }).click();
  await expect(page.getByRole("button", { name: "Confirmar rechazo" })).toBeDisabled();
  await page.getByLabel("Motivo del rechazo").selectOption("TOO_BUSY");
  await expect(page.getByRole("button", { name: "Confirmar rechazo" })).toBeEnabled();
  // Never contact Delivery Hero from a browser test. Only use inbound callbacks.
  const cancelled = await request.put(
    plugin +
      "/remoteId/" +
      remoteId +
      "/remoteOrder/" +
      remoteResponse.remoteOrderId +
      "/posOrderStatus",
    { headers, data: { status: "ORDER_CANCELLED" } },
  );
  expect(cancelled.status()).toBe(200);
  await expect(
    page.getByRole("alert").filter({ hasText: "Se canceló el pedido de PedidosYa #45821" }),
  ).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Entendido" }).click();
  await expect(page.getByText(/PedidosYa #45821/)).toHaveCount(0, { timeout: 15_000 });
  await page.goto(base + "/settings");
  await toggle.uncheck();
  await save.click();
  await expect(page.getByText("Configuración guardada.")).toBeVisible();
  expect((await receive()).status()).toBe(400);
});
