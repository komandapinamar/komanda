import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { buildTenantStorageKey, readBounded } from "./media-keys";
export { buildTenantStorageKey } from "./media-keys";
import { createHash } from "node:crypto";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

export type PresignedUploadRequest = {
  tenantId: string;
  assetId: string;
  mimeType: string;
  byteSize: number;
  checksumSha256Base64: string;
};

export type PresignedUpload = {
  key: string;
  url: string;
  headers: Record<string, string>;
  expiresAt: Date;
};

export interface ObjectStorage {
  createPresignedUpload(
    input: PresignedUploadRequest,
  ): Promise<PresignedUpload>;
  verifyObject(
    key: string,
    expected: { byteSize: number; checksumSha256Base64: string },
  ): Promise<boolean>;
  readObject(key: string, maxBytes: number): Promise<Buffer>;
  writeWebp(key: string, data: Buffer): Promise<void>;
  createReadUrl(key: string, expiresInSeconds?: number): Promise<string>;
}

export class S3ObjectStorage implements ObjectStorage {
  constructor(
    private readonly client: S3Client,
    private readonly bucket: string,
    private readonly uploadTtlSeconds = 300,
  ) {}

  async createPresignedUpload(
    input: PresignedUploadRequest,
  ): Promise<PresignedUpload> {
    const key = buildTenantStorageKey(
      input.tenantId,
      input.assetId,
      input.mimeType,
    );
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ContentType: input.mimeType,
      // No firmar Content-Length: algunos proxys/edges (Railway, HTTP/2)
      // lo normalizan y rompen la firma SigV4. El tamaño se verifica después
      // descargando el objeto en verifyObject.
      ChecksumSHA256: input.checksumSha256Base64,
      Metadata: { tenantId: input.tenantId, assetId: input.assetId },
    });

    return {
      key,
      url: await getSignedUrl(this.client, command, {
        expiresIn: this.uploadTtlSeconds,
      }),
      headers: {
        "content-type": input.mimeType,
        "x-amz-checksum-sha256": input.checksumSha256Base64,
      },
      expiresAt: new Date(Date.now() + this.uploadTtlSeconds * 1000),
    };
  }

  async verifyObject(
    key: string,
    expected: { byteSize: number; checksumSha256Base64: string },
  ) {
    // MinIO no informa ChecksumSHA256 en HeadObject, así que se verifica
    // descargando el objeto y calculando su SHA-256.
    const { Body } = await this.client.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: key }),
    );
    const hash = createHash("sha256");
    let byteSize = 0;
    for await (const chunk of Body as unknown as AsyncIterable<Uint8Array>) {
      byteSize += chunk.length;
      if (byteSize > expected.byteSize) return false;
      hash.update(chunk);
    }
    return (
      byteSize === expected.byteSize &&
      hash.digest("base64") === expected.checksumSha256Base64
    );
  }

  async readObject(key: string, maxBytes: number) {
    const { Body } = await this.client.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: key }),
    );
    if (!Body) throw new Error("Media object missing.");
    return readBounded(Body as AsyncIterable<Uint8Array>, maxBytes);
  }

  async writeWebp(key: string, data: Buffer) {
    await this.client.send(new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ContentType: "image/webp",
      Body: data,
      CacheControl: "private, no-store",
    }));
  }

  createReadUrl(key: string, expiresInSeconds = 300) {
    return getSignedUrl(
      this.client,
      new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      { expiresIn: expiresInSeconds },
    );
  }
}
