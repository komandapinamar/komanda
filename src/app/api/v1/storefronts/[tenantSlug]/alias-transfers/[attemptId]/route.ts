import { z } from "zod";
import { AliasReconciler } from "@/features/payments/application/alias-reconciliation.service";
import { PublicTenantNotFoundError } from "@/features/tenancy/application/public-tenant.service";
import { correlationIdFromRequest } from "@/lib/observability/request-context";
import { nonDisclosingNotFound } from "@/lib/http/problem";

type Route = { params: Promise<{ tenantSlug: string; attemptId: string }> };

export async function POST(request: Request, route: Route) {
  const correlationId = correlationIdFromRequest(request);
  const { tenantSlug, attemptId } = await route.params;
  const headers = { "Cache-Control": "no-store", "X-Correlation-Id": correlationId };
  if (!z.uuid().safeParse(attemptId).success) return nonDisclosingNotFound(correlationId);
  try {
    const status = await new AliasReconciler().status(tenantSlug, attemptId, correlationId);
    if (!status) return nonDisclosingNotFound(correlationId);
    return Response.json(status, { headers });
  } catch (error) {
    if (error instanceof PublicTenantNotFoundError) return nonDisclosingNotFound(correlationId);
    return Response.json({ code: "TRANSFER_CHECK_UNAVAILABLE" }, { status: 503, headers });
  }
}
