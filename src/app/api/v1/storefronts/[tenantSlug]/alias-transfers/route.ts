import { aliasAvailable } from "@/features/payments/application/alias-reconciliation.service";
import { correlationIdFromRequest } from "@/lib/observability/request-context";

export async function GET(request: Request, route: { params: Promise<{ tenantSlug: string }> }) {
  const { tenantSlug } = await route.params;
  const enabled = await aliasAvailable(tenantSlug, correlationIdFromRequest(request)).catch(() => false);
  return Response.json({ enabled }, { headers: { "Cache-Control": "no-store" } });
}
