import "server-only";
import { createHash } from "node:crypto";
import type { mediaAssets } from "@/db/schema";
import { MEDIA_IMAGE_MAX_BYTES } from "@/features/catalog/domain/catalog.rules";
import { IMAGE_WIDTHS, variantKey } from "@/features/catalog/domain/published-media";
import { buildTenantStorageKey } from "@/lib/object-storage/media-keys";
import type { ObjectStorage } from "@/lib/object-storage/object-storage";

type Asset = typeof mediaAssets.$inferSelect;
export class MediaVerificationError extends Error {}

export function verifyKey(asset: Asset) {
  if (asset.storageKey !== buildTenantStorageKey(asset.tenantId, asset.id, asset.mimeType)) {
    throw new MediaVerificationError("Unexpected media key.");
  }
}

export async function verifiedImage(asset: Asset, storage: ObjectStorage) {
  verifyKey(asset);
  if (!asset.mimeType.startsWith("image/") || asset.byteSize > MEDIA_IMAGE_MAX_BYTES) {
    throw new MediaVerificationError("Unsupported image.");
  }
  const bytes = await storage.readObject(asset.storageKey, asset.byteSize);
  if (bytes.length !== asset.byteSize || createHash("sha256").update(bytes).digest("hex") !== asset.checksumSha256) {
    throw new MediaVerificationError("Uploaded object failed verification.");
  }
  return bytes;
}

// Limit simultaneous decodes on a small Cloud Run instance. A burst of legacy
// thumbnail requests for one photo joins the same job, including all widths.
const jobs = new Map<string, Promise<void>>();
let previous = Promise.resolve();

export function publishImage(asset: Asset, storage: ObjectStorage) {
  const key = variantKey(asset, 1280);
  const running = jobs.get(key);
  if (running) return running;
  const job = previous.then(async () => {
    const bytes = await verifiedImage(asset, storage);
    const { default: sharp } = await import("sharp");
    const source = sharp(bytes, { limitInputPixels: 32_000_000, failOn: "warning" });
    const metadata = await source.metadata().catch(() => null);
    if (!metadata || "image/" + metadata.format !== asset.mimeType) {
      throw new MediaVerificationError("Invalid image data.");
    }
    for (const width of IMAGE_WIDTHS) {
      const output = await source.clone().rotate()
        .resize(width, width, { fit: width === 1280 ? "inside" : "cover", withoutEnlargement: true })
        .webp({ quality: width === 1280 ? 83 : 78 })
        .toBuffer()
        .catch(() => { throw new MediaVerificationError("Invalid image data."); });
      await storage.writeWebp(variantKey(asset, width), output);
    }
  }).finally(() => jobs.delete(key));
  previous = job.catch(() => undefined);
  jobs.set(key, job);
  return job;
}

export async function prepareMedia(asset: Asset, storage: ObjectStorage) {
  verifyKey(asset);
  if (asset.mimeType.startsWith("image/")) return publishImage(asset, storage);
  const valid = await storage.verifyObject(asset.storageKey, {
    byteSize: asset.byteSize,
    checksumSha256Base64: Buffer.from(asset.checksumSha256, "hex").toString("base64"),
  });
  if (!valid) throw new MediaVerificationError("Uploaded object failed verification.");
}
