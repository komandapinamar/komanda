import { CatalogConflictError, CatalogService } from "@/features/catalog/application/catalog.service";
import { catalogErrorResponse } from "@/features/catalog/web/catalog-http";
import { administrativeTenantContext } from "@/features/identity/web/tenant-authority";
import { requireOwnerOrAdmin } from "@/lib/authorization/role-guard";
import { problemResponse } from "@/lib/http/problem";
import { correlationIdFromRequest } from "@/lib/observability/request-context";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ tenantId: string }> },
) {
  const correlationId = correlationIdFromRequest(request);
  try {
    const { tenantId } = await params;
    const context = await administrativeTenantContext(request, tenantId, correlationId);
    requireOwnerOrAdmin(context);
    const contentType = request.headers.get("content-type")?.split(";")[0].trim();
    if (contentType?.toLowerCase() !== "application/json") {
      return problemResponse({
        status: 415,
        title: "Unsupported Media Type",
        code: "UNSUPPORTED_MEDIA_TYPE",
        correlationId,
      });
    }
    const body: unknown = await request.json();
    return Response.json(await new CatalogService().importMenu(context, body));
  } catch (error) {
    if (error instanceof SyntaxError) {
      return problemResponse({
        status: 422,
        title: "Validation failed",
        code: "VALIDATION_FAILED",
        correlationId,
      });
    }
    const databaseError = (error as { cause?: { code?: string } })?.cause ?? error;
    const code = (databaseError as { code?: string })?.code;
    return catalogErrorResponse(
      code === "23505" || code === "40P01" ? new CatalogConflictError() : error,
      correlationId,
    );
  }
}
