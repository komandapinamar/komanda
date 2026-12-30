import { withMediaManagement } from "@/features/catalog/web/media-management";
import { mediaUploadInputSchema } from "@/features/catalog/domain/catalog.rules";
import {
  MediaRepository,
  objectStorageFromEnvironment,
} from "@/features/catalog/infrastructure/media.repository";
import { catalogErrorResponse } from "@/features/catalog/web/catalog-http";
import { correlationIdFromRequest } from "@/lib/observability/request-context";

type RouteContext = { params: Promise<{ tenantId: string }> };

export async function POST(request: Request, route: RouteContext) {
  const correlationId = correlationIdFromRequest(request);
  try {
    const { tenantId } = await route.params;
    const result = await withMediaManagement(request, tenantId, correlationId, async (transaction) => {
      const input = mediaUploadInputSchema.parse(await request.json());
      return new MediaRepository(
        transaction,
        tenantId,
        await objectStorageFromEnvironment(),
      ).createUpload(input);
    });
    return Response.json(result, { status: 201, headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const response = catalogErrorResponse(error, correlationId);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }
}
