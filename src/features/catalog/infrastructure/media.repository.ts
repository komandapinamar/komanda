import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { catalogItems, catalogSearchEntries, mediaAssets } from "@/db/schema";
import type { TenantTransaction } from "@/db/tenant-transaction";
import { mediaUrl } from "@/features/catalog/domain/published-media";
import type { ObjectStorage } from "@/lib/object-storage/object-storage";
import { MediaVerificationError } from "./image-variants";
export { MediaVerificationError };

export class MediaAssetNotFoundError extends Error {}
type Asset = typeof mediaAssets.$inferSelect;

export async function findMedia(tx: TenantTransaction, tenantId: string, assetId: string) {
  const [asset] = await tx.select().from(mediaAssets).where(and(
    eq(mediaAssets.tenantId, tenantId), eq(mediaAssets.id, assetId),
  )).limit(1);
  if (!asset || (asset.status !== "pending" && asset.status !== "ready")) {
    throw new MediaAssetNotFoundError("Media asset not found.");
  }
  return asset;
}

export function needsPublication(asset: Asset) {
  return asset.status !== "ready" || asset.publicUrl !== mediaUrl(asset);
}

// Only advance a pending upload or the exact legacy row that we read. Never
// reactivate an asset withdrawn while the private variants were generated.
export async function savePublication(tx: TenantTransaction, asset: Asset) {
  const publicUrl = mediaUrl(asset);
  const [updated] = await tx.update(mediaAssets).set({
    status: "ready", publicUrl, updatedAt: new Date(),
  }).where(and(
    eq(mediaAssets.tenantId, asset.tenantId),
    eq(mediaAssets.id, asset.id),
    eq(mediaAssets.storageKey, asset.storageKey),
    eq(mediaAssets.checksumSha256, asset.checksumSha256),
    eq(mediaAssets.status, asset.status),
    asset.status === "ready" ? sql`${mediaAssets.publicUrl} is distinct from ${publicUrl}` : undefined,
  )).returning();
  if (!updated) {
    const current = await findMedia(tx, asset.tenantId, asset.id);
    if (current.status === "ready" && current.publicUrl === publicUrl) return current;
    throw new MediaVerificationError("Media asset state changed.");
  }
  if (asset.status === "ready" && asset.mimeType.startsWith("image/")) {
    await tx.update(catalogSearchEntries).set({ imageUrl: publicUrl }).where(and(
      eq(catalogSearchEntries.tenantId, asset.tenantId),
      inArray(catalogSearchEntries.itemId, tx.select({ id: catalogItems.id }).from(catalogItems)
        .where(and(eq(catalogItems.tenantId, asset.tenantId), eq(catalogItems.imageAssetId, asset.id)))),
    ));
  }
  return updated;
}

export class MediaRepository {
  constructor(
    private readonly transaction: TenantTransaction,
    private readonly tenantId: string,
    private readonly storage: ObjectStorage,
  ) {}

  async createUpload(input: {
    mimeType: string;
    byteSize: number;
    checksumSha256: string;
  }) {
    const assetId = randomUUID();
    const checksumSha256Base64 = Buffer.from(
      input.checksumSha256,
      "hex",
    ).toString("base64");
    const upload = await this.storage.createPresignedUpload({
      tenantId: this.tenantId,
      assetId,
      mimeType: input.mimeType,
      byteSize: input.byteSize,
      checksumSha256Base64,
    });
    await this.transaction.insert(mediaAssets).values({
      id: assetId,
      tenantId: this.tenantId,
      storageKey: upload.key,
      checksumSha256: input.checksumSha256,
      mimeType: input.mimeType,
      byteSize: input.byteSize,
      status: "pending",
    });
    return {
      assetId,
      uploadUrl: upload.url,
      requiredHeaders: upload.headers,
      expiresAt: upload.expiresAt,
    };
  }
}

let storage: Promise<ObjectStorage> | undefined;
export function objectStorageFromEnvironment() {
  return storage ??= createStorage().catch((error) => {
    storage = undefined;
    throw error;
  });
}

async function createStorage(): Promise<ObjectStorage> {
  const bucket = process.env.OBJECT_STORAGE_BUCKET;
  if (bucket && process.env.OBJECT_STORAGE_PROVIDER === "gcs") {
    const { GcsObjectStorage } = await import("@/lib/object-storage/gcs-object-storage");
    return new GcsObjectStorage(bucket);
  }
  const { S3Client } = await import("@aws-sdk/client-s3");
  const { S3ObjectStorage } = await import("@/lib/object-storage/object-storage");
  const region = process.env.OBJECT_STORAGE_REGION;
  const accessKeyId = process.env.OBJECT_STORAGE_ACCESS_KEY_ID;
  const secretAccessKey = process.env.OBJECT_STORAGE_SECRET_ACCESS_KEY;
  if (!bucket || !region) {
    throw new Error("Object storage is not configured.");
  }
  if (Boolean(accessKeyId) !== Boolean(secretAccessKey)) {
    throw new Error(
      "OBJECT_STORAGE_ACCESS_KEY_ID and OBJECT_STORAGE_SECRET_ACCESS_KEY must be set together or omitted for an IAM role.",
    );
  }
  // En EC2 con instance profile no se pasan credenciales: el SDK resuelve la
  // cadena por defecto (IMDS/rol de IAM). En local o fuera de AWS se pasan
  // explícitamente.
  const credentials =
    accessKeyId && secretAccessKey
      ? { accessKeyId, secretAccessKey }
      : undefined;
  return new S3ObjectStorage(
    new S3Client({
      region,
      // En AWS se omite el endpoint para que el SDK use el endpoint regional
      // de S3; un string vacío en el .env no debe interpretarse como endpoint.
      endpoint: process.env.OBJECT_STORAGE_ENDPOINT?.trim() || undefined,
      forcePathStyle: process.env.OBJECT_STORAGE_FORCE_PATH_STYLE === "true",
      ...(credentials ? { credentials } : {}),
    }),
    bucket,
  );
}
