import { kitchenStream } from "@/features/orders/web/kitchen-stream";
import {
  PublicTenantNotFoundError,
  PublicTenantService,
} from "@/features/tenancy/application/public-tenant.service";
import { nonDisclosingNotFound, problemResponse } from "@/lib/http/problem";
import { correlationIdFromRequest } from "@/lib/observability/request-context";

type RouteContext = { params: Promise<{ tenantSlug: string }> };

export async function GET(request: Request, route: RouteContext) {
  const correlationId = correlationIdFromRequest(request);
  const { tenantSlug } = await route.params;
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(tenantSlug)) {
    return nonDisclosingNotFound(correlationId);
  }

  try {
    const tenant = await new PublicTenantService().resolve(tenantSlug);
    if (tenant.preset !== "gastronomy") return nonDisclosingNotFound(correlationId);

    return new Response(kitchenStream(tenant, correlationId, request.signal), {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store, no-transform",
        "X-Accel-Buffering": "no",
        "X-Correlation-Id": correlationId,
      },
    });
  } catch (error) {
    if (error instanceof PublicTenantNotFoundError) return nonDisclosingNotFound(correlationId);
    return problemResponse({
      status: 503,
      title: "Service Unavailable",
      code: "KITCHEN_UNAVAILABLE",
      correlationId,
    });
  }
}
