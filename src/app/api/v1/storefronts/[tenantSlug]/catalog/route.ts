import { matchesETag } from "@/lib/http/conditional-get";
import { createHash } from "node:crypto";
import { PublicTenantService } from "@/features/tenancy/application/public-tenant.service";
import { cartErrorResponse } from "@/features/cart/web/cart-http";
import { correlationIdFromRequest } from "@/lib/observability/request-context";

type RouteContext = { params: Promise<{ tenantSlug: string }> };

export async function GET(request: Request, route: RouteContext) {
  const correlationId = correlationIdFromRequest(request);
  try {
    const { tenantSlug } = await route.params;
    // Resolve visibility before considering a 304, even for If-None-Match: *.
    const catalog = await new PublicTenantService().catalog(tenantSlug);
    const body = JSON.stringify(catalog);
    const tag = '"' + createHash("sha256").update(body).digest("base64url") + '"';
    const headers = {
      ETag: "W/" + tag,
      "Cache-Control": "private, no-cache",
      "X-Correlation-Id": correlationId,
    };
    if (matchesETag(request, tag)) {
      return new Response(null, { status: 304, headers });
    }
    return new Response(body, { headers: { ...headers, "Content-Type": "application/json" } });
  } catch (error) {
    return cartErrorResponse(error, correlationId);
  }
}
