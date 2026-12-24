import { describe, expect, it, vi } from "vitest";
import { optimizeProductImage } from "@/features/catalog/web/product-image";

function mockImage(width: number, height: number, encoded: Blob | null) {
  const bitmap = { width, height, close: vi.fn() };
  const drawImage = vi.fn();
  const canvas = {
    getContext: () => ({ canvas, drawImage }),
    toBlob: vi.fn((resolve: BlobCallback) => resolve(encoded)),
  };
  vi.stubGlobal("createImageBitmap", vi.fn().mockResolvedValue(bitmap));
  vi.stubGlobal("document", { createElement: () => canvas });
  return { bitmap, drawImage, canvas };
}

describe("product image optimization", () => {
  const small = new File(["small"], "producto.png", { type: "image/png" });
  const large = new File([new Uint8Array(11 * 1024 * 1024)], "foto.original.png", { type: "image/png" });

  it("keeps small images byte-for-byte and releases the bitmap", async () => {
    const { bitmap, drawImage } = mockImage(800, 600, null);
    expect(await optimizeProductImage(small)).toBe(small);
    expect(drawImage).not.toHaveBeenCalled();
    expect(bitmap.close).toHaveBeenCalledOnce();
  });

  it("scales a portrait proportionally and returns only the compressed file", async () => {
    const { bitmap, drawImage } = mockImage(3000, 4000, new Blob(["webp"], { type: "image/webp" }));
    const result = await optimizeProductImage(large);
    expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0, 1200, 1600);
    expect(result).toMatchObject({ name: "foto.original.webp", type: "image/webp", size: 4 });
    expect(bitmap.close).toHaveBeenCalledOnce();
  });

  it("handles a PNG fallback without upscaling or mislabeling it as WebP", async () => {
    const { bitmap, drawImage } = mockImage(960, 720, new Blob(["png"], { type: "image/png" }));
    const result = await optimizeProductImage(large);
    expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0, 960, 720);
    expect(result).toMatchObject({ name: "foto.original.png", type: "image/png", size: 3 });
  });

  it("does not increase the upload size when resizing a light image", async () => {
    const { canvas } = mockImage(2000, 2000, new Blob(["larger"], { type: "image/webp" }));
    expect(await optimizeProductImage(small)).toBe(small);
    expect(canvas.toBlob).toHaveBeenCalledOnce();
  });

  it("stops before uploading an oversized original if encoding fails", async () => {
    const { bitmap } = mockImage(4000, 3000, null);
    await expect(optimizeProductImage(large)).rejects.toThrow("No se pudo optimizar");
    expect(bitmap.close).toHaveBeenCalledOnce();
  });

  it("explains unreadable images", async () => {
    vi.stubGlobal("createImageBitmap", vi.fn().mockRejectedValue(new Error()));
    await expect(optimizeProductImage(small)).rejects.toThrow("No se pudo leer la imagen");
  });
});
