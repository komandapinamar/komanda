import { expect, test } from "@playwright/test";
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import sharp from "sharp";
import { arrangeStorefront } from "../support/storefront-fixture";

test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
test.skip(process.env.KOMANDA_ENV !== "test" || process.env.DATABASE_TEST_INTEGRATION !== "1",
  "Requires a migrated, isolated test database.");

test.beforeEach(async ({ page }) => {
  // Match the lab setup and prevent pagehide beacons from racing fixture
  // teardown. Playwright route interception would disable the browser cache.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.setBlockedURLs", { urls: ["*/api/v1/storefronts/*/analytics/events"] });
});

function origin(slug: string, baseURL: string) {
  const url = new URL(baseURL);
  url.hostname = slug + ".localhost";
  return url.origin;
}

test("printed QR, direct QR and checkout share a cart without loading the menu again", async ({ page, baseURL }) => {
  test.setTimeout(120_000);
  const { slug, db, id, cleanup } = await arrangeStorefront();
  const host = origin(slug, baseURL!);
  const requests: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/api/v1/storefronts/" + slug) && /\/(catalog|schedule|carts)\b/.test(path)) {
      requests.push(request.method() + " " + path.split(slug + "/")[1]);
    }
  });
  try {
    const printed = await page.goto(host + "/?view=list");
    expect(printed?.request().redirectedFrom()).toBeNull();
    expect(printed?.status()).toBe(200);
    await expect(page.getByTestId("menu-item-card")).toHaveCount(2);
    const direct = await page.goto(host + "/order");
    expect(direct?.request().redirectedFrom()).toBeNull();
    expect(direct?.status()).toBe(200);
    await expect(page.getByTestId("menu-item-card")).toHaveCount(2);
    await expect(page.getByTestId("classic-komanda-home-link")).toHaveAttribute("href", /^http/);
    await page.getByRole("button", { name: "Agregar Café", exact: true }).click();
    await page.getByTestId("mobile-cart-checkout").click();
    await expect(page.getByRole("heading", { name: "Resumen del pedido" })).toBeVisible({ timeout: 30_000 });
    expect(requests).toEqual(["POST carts"]);
    await expect(page.getByTestId("schedule-mode-asap")).toBeEnabled();
    // A change of hours after handoff must take effect on the cart reload.
    const nextOpenDay = new Intl.DateTimeFormat("en-US", {
      weekday: "long", timeZone: "America/Argentina/Buenos_Aires",
    }).format(Date.now() + 2 * 86_400_000).toLowerCase();
    await db.query("update tenant_locations set opening_hours=$2 where tenant_id=$1", [
      id, { [nextOpenDay]: [{ open: "10:00", close: "12:00" }] },
    ]);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Resumen del pedido" })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("schedule-mode-asap")).toBeDisabled();
    await expect(page.getByTestId("schedule-slot-picker")).toBeVisible();
    expect(requests).toEqual(["POST carts", expect.stringMatching(/^GET carts\/[\da-f-]+$/)]);
    // Compatibility with an older cart representation that lacks location data.
    await page.route("**/storefronts/" + slug + "/carts/*", async (route) => {
      const response = await route.fetch();
      const json = await response.json();
      delete json.openingHours;
      delete json.timezone;
      await route.fulfill({ response, json });
    });
    const fallback = page.waitForResponse((response) => response.url().endsWith("/" + slug + "/schedule"));
    await page.reload();
    expect((await fallback).status()).toBe(200);
    expect(requests.slice(2)).toEqual([expect.stringMatching(/^GET carts\/[\da-f-]+$/), "GET schedule"]);
    await page.route("**/storefronts/" + slug + "/carts/*", (route) =>
      route.fulfill({ status: 503 }), { times: 1 });
    await page.reload();
    await expect(page.getByText("No pudimos validar tu carrito.")).toBeVisible();
    expect(requests.filter((request) => request === "POST carts")).toHaveLength(1);
    await db.query("update catalog_categories set status='archived' where tenant_id=$1", [id]);
    await page.goto(host);
    // Streaming HTML can still contain a hidden copy while React hydrates.
    const emptyNotice = "El menú todavía se está preparando.";
    await expect(page.getByText(emptyNotice, { exact: true }).filter({ visible: true })).toHaveCount(1);
    await expect(page.getByRole("main")).toContainText(emptyNotice);
    await expect(page.getByTestId("menu-item-card")).toHaveCount(0);
    await db.query("update tenants set status='suspended' where id=$1", [id]);
    for (const path of ["/", "/order"]) {
      for (const target of [host, origin("missing-" + slug, baseURL!)]) {
        const response = await page.goto(target + path);
        expect(response?.request().redirectedFrom()).toBeNull();
        await expect(page.getByRole("heading", { name: "404" })).toBeVisible();
        await expect(page.locator("body")).not.toContainText("Café Central");
      }
    }
  } finally {
    await page.close();
    await cleanup();
  }
});

test("four published thumbnails use the browser cache on the second visit", async ({ page, baseURL }, info) => {
  test.skip(info.project.name !== "multitenant" || !!process.env.OBJECT_STORAGE_BUCKET ||
    !!process.env.PLAYWRIGHT_EXTERNAL_SERVER, "Uses one local object server for the isolated browser suite.");
  test.setTimeout(120_000);
  const { id, slug, item, other, db, category, cleanup } = await arrangeStorefront();
  const host = origin(slug, baseURL!);
  const reads: string[] = [];
  const thumbnail = await sharp({
    create: { width: 192, height: 192, channels: 3, background: "#308569" },
  }).webp().toBuffer();
  const server = createServer((request, response) => {
    const path = new URL(request.url!, "http://localhost").pathname;
    reads.push(path);
    if (request.method !== "GET" || !path.startsWith("/private-fixture/tenants/" + id + "/published/")) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "Content-Type": "image/webp", "Content-Length": thumbnail.length });
    response.end(thumbnail);
  });
  try {
    server.listen(39284, "127.0.0.1");
    await once(server, "listening");
    for (const [index, product] of [item, other, randomUUID(), randomUUID()].entries()) {
      const asset = randomUUID();
      const digest = createHash("sha256").update(asset).digest("hex");
      const path = "/api/media/published/" + id + "/" + asset + "/v1-" + digest + "/1280.webp";
      const url = new URL(path, process.env.KOMANDA_PUBLIC_BASE_URL ?? baseURL).toString();
      await db.query(`insert into media_assets(id,tenant_id,storage_key,mime_type,byte_size,checksum_sha256,status,public_url)
        values($1,$2,$3,'image/png',100,$4,'ready',$5)`, [asset, id, "tenants/" + id + "/media/" + asset + ".png", digest, url]);
      if (index >= 2) {
        await db.query(`insert into catalog_items(id,tenant_id,category_id,name,normalized_name,price,currency,status,sort_order)
          values ($1,$2,$3,$4,$4,100,'ARS','active',$5)`, [product, id, category, "item-" + index, index + 1]);
      }
      await db.query("update catalog_items set image_asset_id=$2 where id=$1", [product, asset]);
    }
    const photos = page.locator('[data-testid="menu-item-card"] img');
    // Resource Timing hides cross-origin sizes on the canonical media host.
    // CDP reports network bytes, including headers, without disabling caching.
    const session = await page.context().newCDPSession(page);
    await session.send("Network.enable");
    const transfers = new Map<string, number | null>();
    session.on("Network.requestWillBeSent", ({ requestId, request }) => {
      if (new URL(request.url).pathname.startsWith("/api/media/published/" + id + "/")) {
        transfers.set(requestId, null);
      }
    });
    session.on("Network.loadingFinished", ({ requestId, encodedDataLength }) => {
      if (transfers.has(requestId)) transfers.set(requestId, encodedDataLength);
    });
    for (const path of ["/", "/order"]) {
      transfers.clear();
      await page.goto(host + path);
      await expect(photos).toHaveCount(4);
      await expect.poll(() => photos.evaluateAll((nodes: HTMLImageElement[]) =>
        nodes.filter((img) => img.complete && img.naturalWidth > 0 && img.currentSrc.endsWith("/192.webp")).length,
      ), { timeout: 25_000 }).toBe(4);
      expect(reads).toHaveLength(4);
      expect(new Set(reads).size).toBe(4);
      expect(reads.every((read) => read.endsWith("/192.webp"))).toBe(true);
      await expect.poll(() => [...transfers.values()].includes(null)).toBe(false);
      const bytes = [...transfers.values()];
      await info.attach(path === "/" ? "thumbnail-first" : "thumbnail-repeat", {
        body: JSON.stringify({ transferBytes: bytes }), contentType: "application/json",
      });
      if (path === "/") {
        expect(bytes).toHaveLength(4);
        expect(bytes.every((size) => size !== null && size > 0)).toBe(true);
      } else {
        // In-memory reuse can also skip the request event entirely.
        expect(bytes.every((size) => size === 0)).toBe(true);
      }
    }
  } finally {
    await page.close();
    server.closeAllConnections();
    server.close();
    await cleanup();
  }
});

test("cart interaction on a 192 item menu with throttled CPU", async ({ page, baseURL }, info) => {
  test.skip(info.project.name !== "multitenant", "One mobile profile per browser suite.");
  test.setTimeout(120_000);
  const { id, slug, db, category, cleanup } = await arrangeStorefront();
  try {
    await db.query(`insert into catalog_items(tenant_id,category_id,name,normalized_name,price,currency,status,sort_order)
      select $1,$2,'item-' || n, 'item-' || n, 150, 'ARS', 'active', n from generate_series(3,192) n`,
      [id, category]);
    const session = await page.context().newCDPSession(page);
    await session.send("Emulation.setCPUThrottlingRate", { rate: 6 });
    await page.goto(origin(slug, baseURL!) + "/order");
    await expect(page.getByTestId("menu-item-card")).toHaveCount(192, { timeout: 30_000 });
    await expect(page.getByTestId("classic-komanda-home-link")).toHaveAttribute("href", /^http/, { timeout: 30_000 });

    // Time a synthetic click through the updated cart count and two animation
    // frames. Keep raw observations in the report without a machine-specific SLA.
    const profile = await page.evaluate(async () => {
      const add = document.querySelector<HTMLButtonElement>('button[aria-label="Agregar Café"]')!;
      const cart = document.querySelector('[data-testid="mobile-cart-open"]')!;
      const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const samplesMs: number[] = [];
      for (let i = 1; i <= 10; i++) {
        const start = performance.now();
        add.click();
        while (!cart.textContent?.includes("(" + i + " ")) {
          if (performance.now() - start > 5000) throw new Error("Cart did not update");
          await nextFrame();
        }
        await nextFrame();
        await nextFrame();
        samplesMs.push(Math.round(performance.now() - start));
      }
      const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
      return {
        domElements: document.getElementsByTagName("*").length,
        ttfbMs: Math.round(navigation.responseStart),
        samplesMs,
      };
    });
    await info.attach("cart-profile", { body: JSON.stringify(profile), contentType: "application/json" });
    await expect(page.getByTestId("mobile-cart-open")).toContainText("(10 items)");
  } finally {
    await page.close();
    await cleanup();
  }
});
