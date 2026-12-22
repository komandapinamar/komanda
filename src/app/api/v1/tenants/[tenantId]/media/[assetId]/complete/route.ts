import { withMediaManagement } from "@/features/catalog/web/media-management";
import {
  findMedia,
  savePublication,
  needsPublication,
  objectStorageFromEnvironment,
} from "@/features/catalog/infrastructure/media.repository";
import { prepareMedia } from "@/features/catalog/infrastructure/image-variants";
import { catalogErrorResponse } from "@/features/catalog/web/catalog-http";
import { correlationIdFromRequest } from "@/lib/observability/request-context";

type RouteContext = { params: Promise<{ tenantId: string; assetId: string }> };

export async function POST(request: Request, route: RouteContext) {
  const correlationId = correlationIdFromRequest(request);
  try {
    const { tenantId, assetId } = await route.params;
    const upload = await withMediaManagement(request, tenantId, correlationId, (tx) =>
      findMedia(tx, tenantId, assetId),
    );
    let asset = upload;
    if (needsPublication(upload)) {
      // Release the connection for decoding and storage I/O, then verify fresh
      // membership and entitlement before changing the publication.
      await prepareMedia(upload, await objectStorageFromEnvironment());
      asset = await withMediaManagement(request, tenantId, correlationId, (tx) =>
        savePublication(tx, upload),
      );
    }
    return Response.json({
      assetId: asset.id,
      status: asset.status,
      publicUrl: asset.publicUrl,
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const response = catalogErrorResponse(error, correlationId);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }
}
