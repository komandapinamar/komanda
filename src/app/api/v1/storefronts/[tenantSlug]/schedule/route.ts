import { PublicTenantService } from "@/features/tenancy/application/public-tenant.service";
import { cartErrorResponse } from "@/features/cart/web/cart-http";
import { correlationIdFromRequest } from "@/lib/observability/request-context";

export async function GET(request: Request, route: { params: Promise<{ tenantSlug: string }> }) {
  const correlationId = correlationIdFromRequest(request);
  try {
    const { tenantSlug } = await route.params;
    const { openingHours, timezone } = await new PublicTenantService().resolve(tenantSlug);
    return Response.json({ openingHours, timezone }, {
      headers: { "Cache-Control": "private, no-store", "X-Correlation-Id": correlationId },
    });
  } catch (error) {
    return cartErrorResponse(error, correlationId);
  }
}
