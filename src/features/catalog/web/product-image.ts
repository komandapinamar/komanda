import { MEDIA_IMAGE_MAX_BYTES } from "../domain/catalog.rules";

const maxImageEdge = 1600;
const optimizeAboveBytes = 1024 * 1024;

export function canvasContext(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("El navegador no pudo procesar la imagen.");
  return context;
}

export function productImageCanvas(bitmap: ImageBitmap) {
  const scale = Math.min(1, maxImageEdge / Math.max(bitmap.width, bitmap.height));
  const context = canvasContext(
    Math.max(1, Math.round(bitmap.width * scale)),
    Math.max(1, Math.round(bitmap.height * scale)),
  );
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, 0, 0, context.canvas.width, context.canvas.height);
  return context;
}

function encode(canvas: HTMLCanvasElement, type: string) {
  return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.85));
}

export async function optimizeProductImage(file: File): Promise<File> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("No se pudo leer la imagen. Probá con otro JPG, PNG o WebP.");
  }

  let canvas: HTMLCanvasElement;
  try {
    if (file.size <= optimizeAboveBytes && Math.max(bitmap.width, bitmap.height) <= maxImageEdge) {
      return file;
    }
    canvas = productImageCanvas(bitmap).canvas;
  } finally {
    bitmap.close();
  }

  let blob = await encode(canvas, "image/webp");
  if (blob?.type === "image/png" && file.type === "image/jpeg") {
    blob = await encode(canvas, "image/jpeg");
  }
  if (!blob?.size || blob.size > MEDIA_IMAGE_MAX_BYTES) {
    throw new Error("No se pudo optimizar la imagen. Probá con una foto de menor resolución.");
  }
  if (blob.size >= file.size) return file;

  const extension = blob.type === "image/jpeg" ? "jpg" : blob.type === "image/png" ? "png" : "webp";
  const name = file.name.replace(/\.[^.]*$/, "").slice(0, 250) || "producto";
  return new File([blob], `${name}.${extension}`, { type: blob.type });
}
