import { withMediaManagement } from "@/features/catalog/web/media-management";
import { verifiedImage, verifyKey } from "@/features/catalog/infrastructure/image-variants";
import {
  findMedia,
  MediaAssetNotFoundError,
  objectStorageFromEnvironment,
} from "@/features/catalog/infrastructure/media.repository";
import { privateMediaHeaders } from "@/features/catalog/infrastructure/public-media";
import { catalogErrorResponse } from "@/features/catalog/web/catalog-http";
import { correlationIdFromRequest } from "@/lib/observability/request-context";

type RouteContext = { params: Promise<{ tenantId: string; assetId: string }> };

export async function GET(request: Request, route: RouteContext) {
  const correlationId = correlationIdFromRequest(request);
  try {
    const { tenantId, assetId } = await route.params;
    const asset = await withMediaManagement(request, tenantId, correlationId, (tx) =>
      findMedia(tx, tenantId, assetId),
    );
    if (asset.status !== "ready") throw new MediaAssetNotFoundError();
    verifyKey(asset);
    const storage = await objectStorageFromEnvironment();
    if (asset.mimeType.startsWith("image/")) {
      const bytes = await verifiedImage(asset, storage);
      return new Response(new Uint8Array(bytes), {
        headers: { ...privateMediaHeaders, "Content-Type": asset.mimeType },
      });
    }
    const location = await storage.createReadUrl(asset.storageKey, 300);
    return new Response(null, { status: 307, headers: { ...privateMediaHeaders, Location: location } });
  } catch (error) {
    const response = catalogErrorResponse(error, correlationId);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }
}
