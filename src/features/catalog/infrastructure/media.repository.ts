import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { S3Client } from "@aws-sdk/client-s3";
import { GcsObjectStorage } from "@/lib/object-storage/gcs-object-storage";
import { mediaAssets } from "@/db/schema";
import type { TenantTransaction } from "@/db/tenant-transaction";
import {
  S3ObjectStorage,
  type ObjectStorage,
} from "@/lib/object-storage/object-storage";

export class MediaAssetNotFoundError extends Error {}
export class MediaVerificationError extends Error {}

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

  async complete(assetId: string) {
    const [asset] = await this.transaction
      .select()
      .from(mediaAssets)
      .where(
        and(
          eq(mediaAssets.tenantId, this.tenantId),
          eq(mediaAssets.id, assetId),
        ),
      )
      .limit(1);
    if (!asset) throw new MediaAssetNotFoundError("Media asset not found.");
    if (asset.status === "ready") {
      return asset;
    }
    const verified = await this.storage.verifyObject(asset.storageKey, {
      byteSize: asset.byteSize,
      checksumSha256Base64: Buffer.from(asset.checksumSha256, "hex").toString(
        "base64",
      ),
    });
    if (!verified) {
      await this.transaction
        .update(mediaAssets)
        .set({ status: "failed", updatedAt: new Date() })
        .where(
          and(
            eq(mediaAssets.tenantId, this.tenantId),
            eq(mediaAssets.id, assetId),
          ),
        );
      throw new MediaVerificationError("Uploaded object failed verification.");
    }
    const publicUrl = await resolvePublicUrl(this.storage, asset.storageKey);
    const [ready] = await this.transaction
      .update(mediaAssets)
      .set({ status: "ready", publicUrl, updatedAt: new Date() })
      .where(
        and(
          eq(mediaAssets.tenantId, this.tenantId),
          eq(mediaAssets.id, assetId),
          eq(mediaAssets.status, "pending"),
        ),
      )
      .returning();
    if (!ready) throw new MediaVerificationError("Media asset state changed.");
    return ready;
  }
}

/**
 * URLs públicas estables: si OBJECT_STORAGE_PUBLIC_BASE_URL está configurado
 * (bucket con lectura anónima o CDN), la URL guardada no expira. Si no, se
 * mantiene el comportamiento anterior (URL firmada con vencimiento de 1 hora).
 */
async function resolvePublicUrl(storage: ObjectStorage, storageKey: string) {
  const publicBaseUrl = process.env.OBJECT_STORAGE_PUBLIC_BASE_URL?.replace(
    /\/+$/,
    "",
  );
  if (publicBaseUrl) {
    // Convert local 127.0.0.1 / localhost storage URLs to same-origin relative paths
    // so mobile devices accessing via tunnel (e.g. kda.ar) proxy through Next.js rewrites.
    const localMatch = publicBaseUrl.match(
      /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?(\/.*)$/i,
    );
    if (localMatch && localMatch[1]) {
      return `${localMatch[1]}/${storageKey}`;
    }
    return `${publicBaseUrl}/${storageKey}`;
  }
  return storage.createReadUrl(storageKey, 3600);
}

export function objectStorageFromEnvironment(): ObjectStorage {
  const bucket = process.env.OBJECT_STORAGE_BUCKET;
  if (bucket && process.env.OBJECT_STORAGE_PROVIDER === "gcs") return new GcsObjectStorage(bucket);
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
