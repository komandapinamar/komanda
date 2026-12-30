const extensions: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "video/mp4": "mp4",
  "video/webm": "webm",
};

export function buildTenantStorageKey(tenantId: string, assetId: string, mimeType: string) {
  const extension = extensions[mimeType];
  if (!extension) throw new Error("Unsupported media type.");
  if (!tenantId || !assetId || tenantId.includes("/") || assetId.includes("/")) {
    throw new Error("Invalid tenant or asset identifier.");
  }
  return `tenants/${tenantId}/media/${assetId}.${extension}`;
}

export async function readBounded(stream: AsyncIterable<Uint8Array>, maxBytes: number) {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of stream) {
    total += chunk.length;
    if (total > maxBytes) throw new Error("Media object exceeds size limit.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, total);
}
