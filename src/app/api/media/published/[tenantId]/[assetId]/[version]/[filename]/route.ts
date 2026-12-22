import { publicImage, type ImageParams } from "@/features/catalog/infrastructure/public-media";

export async function GET(request: Request, route: { params: Promise<ImageParams> }) {
  return publicImage(request, await route.params);
}
