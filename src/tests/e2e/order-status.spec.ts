import { expect, test } from "@playwright/test";

const tenantId = "7c853231-5db0-4c20-96b3-2e9bcdeee016";
const orderId = "22222222-2222-4222-8222-222222222222";
const trackingPath = `/orders/status/${tenantId}/${orderId}`;
const thankYou = "¡Gracias por tu compra!";

test("cash confirmation replaces the open cancellation dialog with the paid receipt", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.addInitScript(id => sessionStorage.setItem(`komanda.cash-pin.${id}`, "7428"), orderId);
  const order = {
    purchaseNumber: "52", tender: "cash", paymentStatus: "pending", fulfillmentStatus: "approved",
    paymentExpiresAt: new Date(Date.now() + 900_000).toISOString(),
  };
  await page.route(`**/api/v1/public/orders/${tenantId}/${orderId}/status`, route => route.fulfill({ json: order }));
  await page.goto(trackingPath);
  const title = page.getByRole("heading", { level: 1 });
  await expect(title).toHaveText("Esperando pago en caja");
  await expect(page.getByRole("timer")).toBeVisible();
  await expect(page.getByText("7428")).toBeVisible();
  await page.getByRole("button", { name: "Cancelar pedido" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();

  order.paymentStatus = "paid";
  await expect(title).toHaveText(thankYou, { timeout: 10_000 });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("timer")).toHaveCount(0);
  await expect(page.getByText("PIN de retiro")).toBeVisible();
  await expect(page.locator('[aria-current="step"]')).toHaveText("Recibido");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

  await page.emulateMedia({ reducedMotion: "reduce" });
  order.fulfillmentStatus = "ready";
  await expect(page.locator('[aria-current="step"]')).toHaveText("Listo", { timeout: 10_000 });
  expect(await page.getByRole("main").evaluate(main => main.getAnimations({ subtree: true }).length)).toBe(0);
});

test("Mercado Pago requires confirmation before showing the thank-you, PIN and tracking QR", async ({ page }) => {
  await page.setExtraHTTPHeaders({ "x-forwarded-host": "demo.localhost:3000" });
  const title = page.getByRole("heading", { level: 1 });
  await page.goto("/checkout/pay/success?status=approved");
  await expect(title).toHaveText("No pudimos identificar tu pago");

  let confirmed = false;
  await page.route("**/api/v1/payments/test-order-52/order-status", route => route.fulfill({
    json: confirmed ? {
      status: "completed", orderId, tenantId, purchaseNumber: "52", pickupPin: "7428",
      paymentStatus: "paid", fulfillmentStatus: "preparing", estimatedWaitMinutes: 15,
    } : { status: "pending", orderId: null },
  }));
  await page.goto("/checkout/pay/success?payment_id=test-order-52&status=approved");
  await expect(title).toHaveText("Estamos confirmando tu pago…");
  await expect(page.getByText("7428")).toHaveCount(0);
  confirmed = true;
  await expect(title).toHaveText(thankYou, { timeout: 10_000 });
  await expect(page.locator('[aria-current="step"]')).toHaveText("En cocina");
  await expect(page.getByText("7428")).toBeVisible();
  await expect(page.getByRole("img", { name: "QR de seguimiento para compra #52" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Abrir seguimiento" })).toHaveAttribute("href", trackingPath);
});
