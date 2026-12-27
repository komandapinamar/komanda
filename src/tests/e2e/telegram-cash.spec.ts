import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

test.skip(process.env.DATABASE_TEST_INTEGRATION !== "1", "Requires an isolated, migrated test database.");
test.beforeEach(async ({ page }) => {
  test.setTimeout(90_000);
  // Never contact Telegram, even if a desktop click navigates unexpectedly.
  await page.context().route("https://t.me/**", route => route.fulfill({ contentType: "text/html", body: "Telegram" }));
  const closeTour = page.getByRole("dialog").getByRole("button", { name: "Cerrar", exact: true });
  await page.addLocatorHandler(closeTour, () => closeTour.click());
  const suffix = randomUUID().slice(0, 8);
  const registration = await page.request.post("/api/v1/auth/register", {
    data: {
      email: `telegram.${suffix}@example.test`,
      password: "owner-test-password",
      businessName: "Minimarket Pinamar",
      slug: `minimarket-${suffix}`,
      preset: "express_retail",
      location: { lat: -37.1075, lng: -56.8614 },
    },
  });
  expect(registration.status()).toBe(201);
  const { redirectUrl } = await registration.json();
  await page.goto(`${redirectUrl}/settings#avisos-efectivo`);
});

async function startBot(page: Page, url: string) {
  const link = new URL(url);
  expect(link.origin + link.pathname).toBe("https://t.me/komanda_e2e_bot");
  const code = link.searchParams.get("start");
  expect(code).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
  const response = await page.request.post("/api/v1/integrations/telegram/webhook", {
    headers: { "X-Telegram-Bot-Api-Secret-Token": "telegram-e2e-only-webhook-secret-83" },
    data: { message: {
      chat: { type: "private", id: 12345 }, from: { id: 12345, is_bot: false }, text: `/start ${code}`,
    } },
  });
  expect(response.status()).toBe(200);
  expect(await response.json()).toMatchObject({
    method: "sendMessage", chat_id: 12345, text: expect.stringContaining("Minimarket Pinamar"),
  });
}

test("desktop shows a QR, confirms automatically and can request a test without saving settings", async ({ page }) => {
  // A narrow desktop window should still offer a QR to scan with a phone.
  await page.setViewportSize({ width: 720, height: 900 });
  const panel = page.locator("#avisos-efectivo");
  await panel.getByRole("button", { name: "Activar avisos por Telegram" }).click();
  const qr = panel.locator("canvas");
  await expect(qr).toBeVisible();
  await expect.poll(() => qr.evaluate((canvas: HTMLCanvasElement) =>
    canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data.some(value => value > 0),
  )).toBe(true);
  const link = await panel.getByRole("link", { name: "Abrir Telegram" }).getAttribute("href");
  await startBot(page, link!);
  await expect(panel.getByText("Telegram vinculado")).toBeVisible({ timeout: 15_000 });
  await expect(qr).toHaveCount(0);
  const send = panel.getByRole("button", { name: "Enviar aviso de prueba" });
  await send.click();
  await expect(panel.getByRole("status").filter({ hasText: "Prueba solicitada" })).toBeVisible();
  await send.click();
  await expect(panel.getByRole("alert")).toContainText("Esperá 30 segundos");
  await panel.getByRole("button", { name: "Desvincular Telegram" }).click();
  await expect(send).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Activar avisos por Telegram" })).toBeVisible();
});

test.describe("mobile", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("one tap opens the bot and returning from Telegram shows the linked chat", async ({ page }) => {
    await page.getByRole("button", { name: "Activar avisos por Telegram" }).click();
    await page.waitForURL("https://t.me/**");
    await startBot(page, page.url());
    await page.goBack();
    await expect(page.getByText("Telegram vinculado")).toBeVisible({ timeout: 15_000 });
    await expect(page.locator("#avisos-efectivo canvas")).toHaveCount(0);
  });
});
