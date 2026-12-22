import { publicBaseUrl } from "@/lib/config/public-site";
import { buildTenantStorageKey } from "@/lib/object-storage/media-keys";

export const IMAGE_WIDTHS = [192, 320, 1280] as const;
export type ImageWidth = (typeof IMAGE_WIDTHS)[number];

// Bump the recipe to publish different bytes at new URLs.
export const IMAGE_RECIPE = 1;
export type AssetIdentity = {
  tenantId: string;
  id: string;
  mimeType: string;
  checksumSha256: string;
};

export function imageVersion(asset: AssetIdentity) {
  return `v${IMAGE_RECIPE}-${asset.checksumSha256}`;
}

export function variantKey(asset: AssetIdentity, width: ImageWidth) {
  return `tenants/${asset.tenantId}/published/${asset.id}/${imageVersion(asset)}/${width}.webp`;
}

export function mediaUrl(asset: AssetIdentity, width: ImageWidth = 1280) {
  if (asset.mimeType.startsWith("image/")) {
    return `${publicBaseUrl()}/api/media/published/${asset.tenantId}/${asset.id}/${imageVersion(asset)}/${width}.webp`;
  }
  const key = buildTenantStorageKey(asset.tenantId, asset.id, asset.mimeType);
  return `${publicBaseUrl()}/api/media/${key}`;
}

export function previewUrl(tenantId: string, assetId: string) {
  return `/api/v1/tenants/${tenantId}/media/${assetId}/preview`;
}

export function mediaTag(tenantId: string) {
  return "komanda-media-" + tenantId;
}
