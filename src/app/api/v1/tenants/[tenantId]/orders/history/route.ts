import { administrativeTenantContext } from "@/features/identity/web/tenant-authority";
import { OrderQueryService } from "@/features/orders/application/order-query.service";
import { orderErrorResponse } from "@/features/orders/web/order-http";
import { correlationIdFromRequest } from "@/lib/observability/request-context";

export async function GET(request: Request, route: { params: Promise<{ tenantId: string }> }) {
  const correlationId = correlationIdFromRequest(request);
  try {
    const { tenantId } = await route.params;
    const context = await administrativeTenantContext(request, tenantId, correlationId);
    const page = await new OrderQueryService().history(context, new URL(request.url).searchParams);
    return Response.json(page, {
      headers: { "X-Correlation-Id": correlationId, "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return orderErrorResponse(error, correlationId);
  }
}
