// Leave older cart snapshots and third-party or local artwork untouched.
const publishedImage = /(\/api\/media\/published\/[\da-f-]+\/[\da-f-]+\/v\d+-[\da-f]{64}\/)(?:192|320|1280)\.webp$/;

export function thumbnail(src: string, width: 192 | 320 = 192) {
  return src.replace(publishedImage, (_, path: string) => path + width + ".webp");
}

export function thumbnailSet(src: string) {
  if (!publishedImage.test(src)) return undefined;
  return `${thumbnail(src)} 192w, ${thumbnail(src, 320)} 320w`;
}
