import { createHash, randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import sharp from "sharp";
import { POST as complete } from "@/app/api/v1/tenants/[tenantId]/media/[assetId]/complete/route";
import { GET as preview } from "@/app/api/v1/tenants/[tenantId]/media/[assetId]/preview/route";
import { administrativeTenantContext } from "@/features/identity/web/tenant-authority";
import { mediaUrl } from "@/features/catalog/domain/published-media";
import { CatalogRepository } from "@/features/catalog/infrastructure/catalog.repository";
import * as media from "@/features/catalog/infrastructure/media.repository";
import { legacyMedia } from "@/features/catalog/infrastructure/public-media";
import { buildTenantStorageKey } from "@/lib/object-storage/media-keys";
import { createVerifiedTenantContext } from "@/lib/tenant-context/types";
import { arrangeStorefront } from "../support/storefront-fixture";

vi.mock("@/features/identity/web/tenant-authority", () => ({
  administrativeTenantContext: vi.fn(),
}));

const databaseTest = process.env.DATABASE_TEST_INTEGRATION === "1" ? it : it.skip;

databaseTest("protects drafts and checks membership again after writing the variants", async () => {
  const { id: tenantId, db, cleanup } = await arrangeStorefront();
  const bytes = await sharp({
    create: { width: 640, height: 480, channels: 3, background: "#345678" },
  }).jpeg().toBuffer();
  const assetId = randomUUID();
  const checksumSha256 = createHash("sha256").update(bytes).digest("hex");
  const key = buildTenantStorageKey(tenantId, assetId, "image/jpeg");
  const route = { params: Promise.resolve({ assetId, tenantId }) };
  const request = new Request("https://app.test/api/v1/tenants/" + tenantId + "/media/" + assetId);
  const authorize = vi.mocked(administrativeTenantContext);
  const context = (role: "admin" | "employee") => createVerifiedTenantContext({
    tenantId,
    correlationId: randomUUID(),
    source: "administrative",
    actor: { kind: "user", userId: randomUUID(), membershipId: randomUUID(), role },
  });
  const storage = {
    readObject: vi.fn(async () => bytes),
    writeWebp: vi.fn(),
    verifyObject: vi.fn(),
    createPresignedUpload: vi.fn(),
    createReadUrl: vi.fn(),
  };
  vi.spyOn(media, "objectStorageFromEnvironment").mockResolvedValue(storage);
  const entitlement = vi.spyOn(CatalogRepository.prototype, "hasCatalogEntitlement").mockResolvedValue(true);
  try {
    await db.query(`insert into media_assets(id, tenant_id, storage_key, mime_type, byte_size, checksum_sha256, status)
      values($1, $2, $3, 'image/jpeg', $4, $5, 'pending')`, [assetId, tenantId, key, bytes.length, checksumSha256]);
    authorize.mockResolvedValue(context("employee"));
    expect((await complete(request, route)).status).toBe(404);
    expect(storage.readObject).not.toHaveBeenCalled();

    authorize.mockResolvedValueOnce(context("admin"));
    expect((await complete(request, route)).status).toBe(404);
    expect(storage.writeWebp).toHaveBeenCalledTimes(3);
    const pending = await db.query("select status from media_assets where id=$1", [assetId]);
    expect(pending.rows[0].status).toBe("pending");

    authorize.mockResolvedValue(context("admin"));
    const result = await complete(request, route);
    expect(result.status).toBe(200);
    expect((await result.json()).publicUrl).toBe(mediaUrl({ tenantId, id: assetId, checksumSha256, mimeType: "image/jpeg" }));
    expect((await legacyMedia(tenantId, assetId + ".jpg")).status).toBe(404);
    const image = await preview(request, route);
    expect(image.status).toBe(200);
    expect(image.headers.get("cache-control")).toBe("private, no-store");
    expect(Buffer.from(await image.arrayBuffer())).toEqual(bytes);
    entitlement.mockResolvedValueOnce(false);
    expect((await preview(request, route)).status).toBe(404);
    authorize.mockResolvedValue(context("employee"));
    expect((await preview(request, route)).status).toBe(404);
    expect(storage.createReadUrl).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
    await cleanup();
  }
});
