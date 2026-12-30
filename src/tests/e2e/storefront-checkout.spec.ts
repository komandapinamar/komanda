import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import {
  acceptanceEnabled,
  arrangeTenantPair,
  attachTestPaymentAccount,
  createCart,
  createPublishedCatalog,
  setTenantOperational,
} from "./support/acceptance";

test.describe("storefront checkout", () => {
  test.skip(
    !acceptanceEnabled,
    "Requires E2E_MULTITENANT_READY=1 and an isolated migrated database.",
  );

  test("restores the saved cart after cancelling a cash order", async ({ page }) => {
    test.slow();
    const { tenantA } = await arrangeTenantPair(page.request, "restore-cart");
    await createPublishedCatalog(page.request, tenantA, "Café");
    await setTenantOperational(tenantA.id, { menuTheme: "reels" });
    await page.setExtraHTTPHeaders({ "x-forwarded-host": `${tenantA.slug}.localhost:3000` });

    const openCart = page.getByRole("button", { name: /Ver pedido, 1 producto,/ });
    await page.goto("/order");
    await page.getByTestId("action-btn-add").first().click();
    await expect(openCart).toBeVisible();
    await page.reload();
    await expect(openCart).toBeVisible();
    await page.getByRole("button", { name: /Ir al checkout/ }).click();
    await page.getByRole("textbox", { name: "Nombre" }).fill("Ana");
    await page.getByRole("button", { name: "Efectivo en mostrador" }).click();

    const confirm = page.getByRole("button", { name: "Confirmar pedido en efectivo" });
    await expect(confirm).toBeEnabled();
    const cartReads: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "GET" && request.url().includes("/carts/")) {
        cartReads.push(request.url());
      }
    });
    await confirm.click();
    await expect(page.getByRole("heading", { name: "Esperando pago en caja" })).toBeVisible();
    expect(cartReads).toEqual([]);
    await page.getByRole("button", { name: "Cancelar pedido" }).click();
    await page.getByRole("button", { name: "Sí, cancelar" }).click();
    await expect(page).toHaveURL(/\/order$/);
    await expect(openCart).toBeVisible();
    await openCart.click();
    await expect(page.getByTestId("cart-ticket")).toContainText("Producto Café");
  });

  test("isolates A/B carts, rejects stale checkout and hides suspended tenants", async ({
    page, baseURL,
  }) => {
    const pair = await arrangeTenantPair(page.request, "storefront");
    const catalogA = await createPublishedCatalog(
      page.request,
      pair.tenantA,
      "Storefront A",
    );
    const catalogB = await createPublishedCatalog(
      page.request,
      pair.tenantB,
      "Storefront B",
    );
    await setTenantOperational(pair.tenantA.id);
    await setTenantOperational(pair.tenantB.id);

    const cartA = await createCart(
      page.request,
      pair.tenantA,
      catalogA.item.id,
    );
    await createCart(page.request, pair.tenantB, catalogB.item.id);

    const foreignCart = await page.request.get(
      `/api/v1/storefronts/${pair.tenantB.slug}/carts/${cartA.id}`,
    );
    expect(foreignCart.status()).toBe(404);

    const changed = await page.request.patch(
      `/api/v1/tenants/${pair.tenantA.id}/catalog/items/${catalogA.item.id}`,
      {
        headers: { "If-Match": String(catalogA.item.version) },
        data: { price: "4100.00" },
      },
    );
    expect(changed.ok()).toBe(true);

    const pay = () => page.request.post(
      `/api/v1/storefronts/${pair.tenantA.slug}/carts/${cartA.id}/payment-sessions`,
      {
        headers: { "Idempotency-Key": randomUUID() },
        data: {
          customer: { name: "Cliente A" },
          cartVersion: cartA.version,
        },
      },
    );
    const disconnected = await pay();
    expect(disconnected.status()).toBe(503);
    expect((await disconnected.json()).code).toBe("PAYMENT_PROVIDER_UNAVAILABLE");
    await attachTestPaymentAccount(pair.tenantA.id);
    const staleCheckout = await pay();
    expect(staleCheckout.status()).toBe(409);
    expect((await staleCheckout.json()).code).toBe("PAYMENT_SESSION_CONFLICT");

    const storefront = new URL("/order", baseURL);
    storefront.hostname = pair.tenantA.slug + ".localhost";
    await page.goto(storefront.href);
    await expect(page.getByRole("heading", { name: "Producto Storefront A", exact: true })).toBeVisible();
    await expect(page.getByText("Producto Storefront B")).toHaveCount(0);

    await setTenantOperational(pair.tenantB.id, { active: false });
    const suspended = await page.request.get(
      `/api/v1/storefronts/${pair.tenantB.slug}/catalog`,
    );
    expect(suspended.status()).toBe(404);
  });
});
