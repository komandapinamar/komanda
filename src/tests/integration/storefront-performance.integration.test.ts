import { createHash, randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { GET as getCatalog } from "@/app/api/v1/storefronts/[tenantSlug]/catalog/route";
import { catalogItems } from "@/db/schema";
import { withTenantIdTransaction } from "@/db/tenant-transaction";
import { CartService } from "@/features/cart/application/cart.service";
import { CartRepository } from "@/features/cart/infrastructure/cart.repository";
import { backfillMedia } from "@/features/catalog/application/media-backfill";
import { CatalogRepository } from "@/features/catalog/infrastructure/catalog.repository";
import { imageVersion, mediaUrl, previewUrl, variantKey, IMAGE_WIDTHS } from "@/features/catalog/domain/published-media";
import { legacyMedia, publicImage } from "@/features/catalog/infrastructure/public-media";
import { CreateCashOrderService, OrderConflictError } from "@/features/orders/application/create-cash-order.service";
import { OrderSchedulingError } from "@/features/orders/domain/order-scheduling";
import { PublicationCache } from "@/features/tenancy/application/publication-cache";
import { PublicTenantNotFoundError, PublicTenantService } from "@/features/tenancy/application/public-tenant.service";
import { flushStorefrontPurges } from "@/features/tenancy/application/storefront-purge";
import { buildTenantStorageKey } from "@/lib/object-storage/media-keys";
import * as telemetry from "@/lib/observability/telemetry";
import { arrangeStorefront } from "../support/storefront-fixture";

function catalog(slug: string, tag?: string) {
  return getCatalog(new Request("https://kda.ar/api/v1/storefronts/" + slug + "/catalog", {
    headers: tag ? { "If-None-Match": tag } : {},
  }), { params: Promise.resolve({ tenantSlug: slug }) });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe.runIf(process.env.DATABASE_TEST_INTEGRATION === "1")("published menus and checkout", () => {
  it("checks ownership, availability and the committed revision on two independent caches", async () => {
    const store = await arrangeStorefront({ addons: true });
    const { id, db, slug, item, option, category } = store;
    const instances = [new PublicTenantService(new PublicationCache()), new PublicTenantService(new PublicationCache())];
    const logs = vi.spyOn(telemetry, "recordDatabaseLog");
    try {
      const [a, b] = await Promise.all(instances.map((server) => server.catalog(slug)));
      expect(a).toEqual(b);
      expect(a.orderingAvailable).toBe(true);
      expect(a.tenant).not.toHaveProperty("id");
      expect(a.categories[0].items[0].price).toBe("100.00");
      expect((await instances[0].catalog(slug, { includeOwnerNotice: true })).tenant.id).toBe(id);
      expect(await instances[0].catalog(slug)).toEqual(a);
      const reads = logs.mock.calls.filter(([name]) => name === "storefront.catalog").map(([, timing]) => timing);
      expect(reads.map((read) => read["komanda.catalog.cache"])).toEqual(["miss", "miss", "miss", "hit"]);
      expect(Number(reads[0]["komanda.db.sql_count"]) - Number(reads[3]["komanda.db.sql_count"])).toBe(8);
      expect((await instances[0].listActiveDirectory()).find((tenant) => tenant.id === id))
        .toMatchObject({ categoriesCount: 1, locationAddress: "Calle 1" });
      const first = await catalog(slug);
      const etag = first.headers.get("etag")!;
      expect(first.status).toBe(200);
      expect(etag).toMatch(/^W\//);
      const unchanged = await catalog(slug, '"other", ' + etag.slice(2));
      expect(unchanged.status).toBe(304);
      expect(await unchanged.text()).toBe("");

      await expect(withTenantIdTransaction(id, async (tx) => {
        await tx.update(catalogItems).set({ price: "2.00" }).where(eq(catalogItems.id, item));
        throw new Error("rollback");
      })).rejects.toThrow("rollback");
      expect((await catalog(slug, etag)).status).toBe(304);
      // Another product is already version 5. The old max(version) did not change here.
      await withTenantIdTransaction(id, (tx) =>
        tx.update(catalogItems).set({ price: "120.00", version: 2 }).where(eq(catalogItems.id, item)),
      );
      const edited = await catalog(slug, etag);
      expect(edited.status).toBe(200);
      for (const server of instances) {
        const fresh = await server.catalog(slug);
        expect(fresh.revision).toBeGreaterThan(a.revision);
        expect(fresh.categories[0].items[0].price).toBe("120.00");
      }
      await db.query("update addon_options set price_delta=7 where id=$1", [option]);
      const modified = await catalog(slug, edited.headers.get("etag")!);
      expect(modified.status).toBe(200);
      expect((await modified.json()).categories[0].items[0].addonGroups[0].options[0].priceDelta).toBe("7.00");
      await db.query("update tenant_locations set opening_hours=$2 where tenant_id=$1", [
        id, { friday: [{ open: "12:00", close: "20:00" }] },
      ]);
      expect((await catalog(slug, modified.headers.get("etag")!)).status).toBe(200);
      await db.query("update tenant_settings set sales_enabled=false, menu_theme='reels' where tenant_id=$1", [id]);
      expect((await instances[0].listDirectoryListing([id]))[id]).toBe(false);
      for (const server of instances) {
        expect(await server.catalog(slug)).toMatchObject({ menuTheme: "reels", orderingAvailable: false });
      }
      await db.query("update catalog_items set status='archived' where id=$1", [item]);
      await db.query(`insert into catalog_items(tenant_id,category_id,name,normalized_name,price,currency,status)
        values ($1,$2,'Importado','importado',45,'ARS','active')`, [id, category]);
      for (const server of instances) {
        const items = (await server.catalog(slug)).categories[0].items;
        expect(items.map(({ name }) => name).sort()).toEqual(["Importado", "Té"]);
      }
      await db.query("update tenants set status='suspended' where id=$1", [id]);
      expect((await catalog(slug, "*")).status).toBe(404);
      for (const server of instances) await expect(server.catalog(slug)).rejects.toThrow(PublicTenantNotFoundError);
      await db.query("update tenants set status='active',slug=$2,normalized_slug=$2 where id=$1", [id, slug + "-new"]);
      for (const server of instances) await expect(server.catalog(slug)).rejects.toThrow(PublicTenantNotFoundError);
      const other = await arrangeStorefront();
      try {
        await db.query("update tenants set slug=$2,normalized_slug=$2 where id=$1", [other.id, slug]);
        for (const server of instances) {
          const result = await server.catalog(slug, { includeOwnerNotice: true });
          expect(result.tenant.id).toBe(other.id);
          expect(result.categories[0].items[0].id).toBe(other.item);
        }
      } finally {
        await other.cleanup();
      }
    } finally {
      await store.cleanup();
    }
  });

  it("queries 50 selections in three reads and rejects stale cash orders before conversion", async () => {
    const { db, id, item, option, slug, cleanup } = await arrangeStorefront({ addons: true });
    const carts = new CartService();
    const orders = new CreateCashOrderService();
    const request = { kind: "item" as const, resourceId: item, quantity: 1, optionIds: [option] };
    const lines = Array.from({ length: 50 }, () => request);
    try {
      await withTenantIdTransaction(id, async (tx) => {
        const select = vi.spyOn(tx, "select");
        const result = await new CartRepository(tx, id).loadSelections(lines, { publishedOnly: true });
        expect(result).toHaveLength(50);
        expect(result.every((row) => row?.addonGroups[0].options[0].id === option)).toBe(true);
        expect(select).toHaveBeenCalledTimes(3);
      });
      await db.query("update catalog_items set track_stock=true, stock_quantity=50 where id=$1", [item]);
      const cart = await carts.create(slug, { lines }, randomUUID());
      expect(cart.lines).toHaveLength(50);
      expect(cart.total).toBe("5250.00");
      const pay = () => orders.create({
        tenantSlug: slug, cartId: cart.id, idempotencyKey: randomUUID(),
        body: { customer: { name: "Prueba" }, cartVersion: cart.version },
      });
      await db.query("update addon_options set price_delta=10 where id=$1", [option]);
      await expect(pay()).rejects.toThrow(OrderConflictError);
      await db.query("update addon_options set price_delta=5 where id=$1", [option]);
      await db.query("update catalog_items set price=200 where id=$1", [item]);
      await expect(pay()).rejects.toThrow(OrderConflictError);
      await db.query("update catalog_items set price=100, stock_quantity=49 where id=$1", [item]);
      await expect(pay()).rejects.toThrow(OrderConflictError);
      await db.query("update catalog_items set stock_quantity=50 where id=$1", [item]);
      // Always closed at the fixture's clock.
      const fixedOrders = new CreateCashOrderService(new PublicTenantService(), () => new Date("2020-01-06T10:00:00Z"));
      await db.query("update tenant_locations set opening_hours=$2 where tenant_id=$1", [
        id, { friday: [{ open: "12:00", close: "20:00" }] },
      ]);
      await expect(fixedOrders.create({
        tenantSlug: slug, cartId: cart.id, idempotencyKey: randomUUID(), body: { customer: { name: "Prueba" } },
      })).rejects.toThrow(OrderSchedulingError);
      expect((await db.query("select id from orders where tenant_id=$1", [id])).rows).toHaveLength(0);
      await db.query("update tenant_locations set opening_hours='{}' where tenant_id=$1", [id]);
      expect((await pay()).total).toBe("5250.00");
      expect((await db.query("select stock_quantity from catalog_items where id=$1", [item])).rows[0].stock_quantity).toBe(0);
      expect((await db.query("select id from order_line_options where tenant_id=$1", [id])).rows).toHaveLength(50);
    } finally {
      await cleanup();
    }
  });

  it("counts stock across individual lines and components of multiple combos", async () => {
    const { id, slug, db, item, category, cleanup } = await arrangeStorefront();
    const combo = randomUUID();
    const lines = [
      { kind: "combo", resourceId: combo, quantity: 2 },
      { kind: "item", resourceId: item, quantity: 1 },
    ];
    try {
      await db.query(`insert into catalog_combos(id,tenant_id,category_id,name,normalized_name,price,currency,status)
        values($1,$2,$3,'Doble','doble',180,'ARS','active')`, [combo, id, category]);
      await db.query("insert into combo_items(tenant_id,combo_id,item_id,quantity) values($1,$2,$3,2)",
        [id, combo, item]);
      await db.query("update catalog_items set track_stock=true, stock_quantity=4 where id=$1", [item]);
      const create = () => new CartService().create(slug, { lines }, randomUUID());
      await expect(create()).rejects.toThrow("Insufficient stock.");
      await db.query("update catalog_items set stock_quantity=5 where id=$1", [item]);
      const cart = await create();
      expect(cart.total).toBe("460.00");
      const order = await new CreateCashOrderService().create({
        tenantSlug: slug, cartId: cart.id, idempotencyKey: randomUUID(),
        body: { customer: { name: "Cliente" }, cartVersion: cart.version },
      });
      expect(order.total).toBe("460.00");
      expect((await db.query("select stock_quantity from catalog_items where id=$1", [item])).rows[0].stock_quantity).toBe(0);
    } finally {
      await cleanup();
    }
  });

  it("publishes add-on photos only through an active product and purges withdrawn links", async () => {
    const { id, slug, item, category, group, option, db, cleanup } = await arrangeStorefront({ addons: true });
    const asset = { id: randomUUID(), tenantId: id, mimeType: "image/png", checksumSha256: "a".repeat(64) };
    const url = mediaUrl(asset);
    const image = () => publicImage(new Request(url, { headers: { "If-None-Match": "*" } }), {
      tenantId: id, assetId: asset.id, version: imageVersion(asset), filename: "1280.webp",
    });
    const publishedOption = async () => (await (await catalog(slug)).json())
      .categories[0].items[0].addonGroups[0].options[0];
    try {
      await db.query(`insert into media_assets(id,tenant_id,storage_key,mime_type,byte_size,checksum_sha256,status,public_url)
        values($1,$2,$3,'image/png',100,$4,'ready',$5)`,
        [asset.id, id, buildTenantStorageKey(id, asset.id, asset.mimeType), asset.checksumSha256, url]);
      expect((await publishedOption()).imageUrl).toBeNull();
      await db.query("update addon_options set image_asset_id=$2 where id=$1", [option, asset.id]);
      expect((await publishedOption()).imageUrl).toBe(url);
      expect((await image()).status).toBe(304);
      for (const [table, row, status] of [
        ["addon_options", option, "unavailable"], ["addon_groups", group, "draft"],
        ["catalog_items", item, "archived"], ["catalog_categories", category, "archived"],
      ]) {
        await db.query("update tenants set storefront_purge_token=null where id=$1", [id]);
        await db.query(`update ${table} set status=$2 where id=$1`, [row, status]);
        expect((await image()).status).toBe(404);
        expect((await db.query("select storefront_purge_token from tenants where id=$1", [id]))
          .rows[0].storefront_purge_token).toBeTruthy();
        await db.query(`update ${table} set status='active' where id=$1`, [row]);
        expect((await image()).status).toBe(304);
      }
      await db.query("update tenants set storefront_purge_token=null where id=$1", [id]);
      await db.query("delete from item_addon_groups where tenant_id=$1 and item_id=$2", [id, item]);
      expect((await image()).status).toBe(404);
      expect((await db.query("select storefront_purge_token from tenants where id=$1", [id]))
        .rows[0].storefront_purge_token).toBeTruthy();
      const groups = await withTenantIdTransaction(id, (tx) => new CatalogRepository(tx, id).listAddonGroupsWithOptions());
      expect(groups[0].options[0].imageUrl).toBe(previewUrl(id, asset.id));
    } finally {
      await cleanup();
    }
  });

  it("migrates private photos once, validates membership and rechecks visibility before 304", async () => {
    const { id, db, item, slug, cleanup } = await arrangeStorefront();
    const source = await sharp({ create: { width: 1440, height: 960, channels: 3, background: "#349960" } }).png().toBuffer();
    const asset = {
      id: randomUUID(), tenantId: id, mimeType: "image/png",
      checksumSha256: createHash("sha256").update(source).digest("hex"),
    };
    const key = buildTenantStorageKey(id, asset.id, asset.mimeType);
    const objects = new Map<string, Buffer>([[key, source]]);
    const storage = {
      createPresignedUpload: vi.fn(), createReadUrl: vi.fn(), verifyObject: vi.fn(),
      readObject: vi.fn(async (path: string) => objects.get(path)!),
      writeWebp: vi.fn(async (path: string, bytes: Buffer) => { objects.set(path, bytes); }),
    };
    const getStorage = async () => storage;
    const image = (tag?: string) => publicImage(new Request(mediaUrl(asset, 192), {
      headers: tag ? { "If-None-Match": tag } : {},
    }), { tenantId: id, assetId: asset.id, version: imageVersion(asset), filename: "192.webp" }, getStorage);
    try {
      await db.query(`insert into media_assets(id,tenant_id,storage_key,mime_type,byte_size,checksum_sha256,status,public_url)
        values($1,$2,$3,'image/png',$4,$5,'ready','https://old.invalid/signed')`,
        [asset.id, id, key, source.length, asset.checksumSha256]);
      expect((await image()).status).toBe(404);
      await db.query("update catalog_items set image_asset_id=$2 where id=$1", [item, asset.id]);
      const first = await catalog(slug);
      expect((await first.json()).categories[0].items[0].imageUrl).toBe(mediaUrl(asset));
      expect(await backfillMedia({ tenantId: id, apply: false }, getStorage)).toMatchObject({ outdated: 1, migrated: 0 });
      expect(storage.readObject).not.toHaveBeenCalled();
      expect(await backfillMedia({ tenantId: id, apply: true }, getStorage)).toMatchObject({ migrated: 1, failed: 0 });
      expect(await backfillMedia({ tenantId: id, apply: true }, getStorage)).toMatchObject({ outdated: 0 });
      expect(storage.readObject).toHaveBeenCalledTimes(1);
      expect(storage.writeWebp).toHaveBeenCalledTimes(3);
      for (const width of IMAGE_WIDTHS) {
        const metadata = await sharp(objects.get(variantKey(asset, width))).metadata();
        expect(metadata.format).toBe("webp");
        expect(metadata.width).toBe(width);
        if (width !== 1280) expect(metadata.height).toBe(width);
      }
      const result = await image();
      expect(result.status).toBe(200);
      expect(result.headers.get("cache-control")).toContain("public, max-age=60");
      expect(result.headers.get("cache-control")).not.toContain("immutable");
      expect(result.headers.get("content-type")).toBe("image/webp");
      expect(Buffer.from(await result.arrayBuffer())).toEqual(objects.get(variantKey(asset, 192)));
      const tag = result.headers.get("etag")!;
      expect((await image(tag)).status).toBe(304);
      expect(storage.readObject).toHaveBeenCalledTimes(2);
      expect((await legacyMedia(id, asset.id + ".png")).headers.get("location")).toBe(mediaUrl(asset));
      expect(storage.createReadUrl).not.toHaveBeenCalled();
      await db.query("update catalog_items set status='archived' where id=$1", [item]);
      expect((await image(tag)).status).toBe(404);
      expect((await legacyMedia(id, asset.id + ".png")).status).toBe(404);

      vi.stubEnv("CLOUDFLARE_ZONE_ID", "fixture");
      vi.stubEnv("CLOUDFLARE_CACHE_PURGE_TOKEN", "fixture");
      const purge = vi.fn(async () => {
        await db.query("update tenants set status='suspended' where id=$1", [id]);
        return Response.json({ success: true });
      });
      vi.stubGlobal("fetch", purge);
      await flushStorefrontPurges();
      const token = async () => (await db.query("select storefront_purge_token from tenants where id=$1", [id])).rows[0].storefront_purge_token;
      expect(purge).toHaveBeenCalledWith(expect.stringContaining("/purge_cache"),
        expect.objectContaining({ body: expect.stringContaining("komanda-media-" + id) }));
      expect(await token()).toBeTruthy();
      purge.mockResolvedValueOnce(Response.json({ success: false }));
      await flushStorefrontPurges();
      expect(await token()).toBeTruthy();
      purge.mockResolvedValueOnce(Response.json({ success: true }));
      await flushStorefrontPurges();
      expect(await token()).toBeNull();
    } finally {
      await cleanup();
    }
  });
});
