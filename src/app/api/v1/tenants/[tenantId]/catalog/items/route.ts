import { CatalogService } from "@/features/catalog/application/catalog.service";
import { catalogErrorResponse } from "@/features/catalog/web/catalog-http";
import { administrativeTenantContext } from "@/features/identity/web/tenant-authority";
import { requireOwnerOrAdmin } from "@/lib/authorization/role-guard";
import { correlationIdFromRequest } from "@/lib/observability/request-context";

type RouteContext = { params: Promise<{ tenantId: string }> };

export async function GET(request: Request, route: RouteContext) {
  const correlationId = correlationIdFromRequest(request);
  try {
    const { tenantId } = await route.params;
    const context = await administrativeTenantContext(request, tenantId, correlationId);
    const includeAddonGroups = new URL(request.url).searchParams.get("include") === "addonGroups";
    return Response.json({ data: await new CatalogService().listItems(context, { includeAddonGroups }) });
  } catch (error) {
    return catalogErrorResponse(error, correlationId);
  }
}

export async function POST(request: Request, route: RouteContext) {
  const correlationId = correlationIdFromRequest(request);
  try {
    const { tenantId } = await route.params;
    const context = await administrativeTenantContext(request, tenantId, correlationId);
    requireOwnerOrAdmin(context);
    const item = await new CatalogService().createItem(context, await request.json());
    return Response.json(item, { status: 201 });
  } catch (error) {
    return catalogErrorResponse(error, correlationId);
  }
}
