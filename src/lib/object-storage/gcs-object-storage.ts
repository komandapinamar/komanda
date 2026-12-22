import { Storage } from "@google-cloud/storage";
import { createHash } from "node:crypto";
import { buildTenantStorageKey, readBounded } from "./media-keys";
import type { ObjectStorage, PresignedUploadRequest } from "./object-storage";

export class GcsObjectStorage implements ObjectStorage {
  private readonly storage = new Storage();

  constructor(private readonly bucket: string) {}

  async createPresignedUpload(input: PresignedUploadRequest) {
    const key = buildTenantStorageKey(input.tenantId, input.assetId, input.mimeType);
    const expiresAt = new Date(Date.now() + 300_000);
    const extensionHeaders = { "x-goog-if-generation-match": "0" };
    const [url] = await this.storage.bucket(this.bucket).file(key).getSignedUrl({
      version: "v4", action: "write", expires: expiresAt, contentType: input.mimeType, extensionHeaders,
    });
    return { key, url, expiresAt, headers: { "content-type": input.mimeType, ...extensionHeaders } };
  }

  async verifyObject(key: string, expected: { byteSize: number; checksumSha256Base64: string }) {
    const stream = this.storage.bucket(this.bucket).file(key).createReadStream();
    const hash = createHash("sha256");
    let bytes = 0;
    for await (const chunk of stream) {
      bytes += chunk.length;
      if (bytes > expected.byteSize) return false;
      hash.update(chunk);
    }
    return bytes === expected.byteSize && hash.digest("base64") === expected.checksumSha256Base64;
  }

  async readObject(key: string, maxBytes: number) {
    const stream = this.storage.bucket(this.bucket).file(key).createReadStream();
    return readBounded(stream, maxBytes);
  }

  async writeWebp(key: string, data: Buffer) {
    await this.storage.bucket(this.bucket).file(key).save(data, {
      resumable: false,
      contentType: "image/webp",
      metadata: { cacheControl: "private, no-store" },
    });
  }

  async createReadUrl(key: string, expiresInSeconds: number) {
    const [url] = await this.storage.bucket(this.bucket).file(key).getSignedUrl({
      version: "v4", action: "read", expires: Date.now() + expiresInSeconds * 1000,
    });
    return url;
  }
}
