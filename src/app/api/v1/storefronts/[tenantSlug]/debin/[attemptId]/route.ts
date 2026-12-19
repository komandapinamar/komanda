import { z } from "zod";
import { handleDebin } from "@/features/payments/application/debin.service";
import { DebinConflict, DebinInvalidAccount } from "@/features/payments/domain/debin";
import { PublicTenantNotFoundError } from "@/features/tenancy/application/public-tenant.service";
import { correlationIdFromRequest } from "@/lib/observability/request-context";
import { nonDisclosingNotFound } from "@/lib/http/problem";

type Route = { params: Promise<{ tenantSlug: string; attemptId: string }> };

export async function POST(request: Request, route: Route) {
  const correlationId = correlationIdFromRequest(request);
  const { tenantSlug, attemptId } = await route.params;
  const headers = { "Cache-Control": "no-store", "X-Correlation-Id": correlationId };
  if (!z.uuid().safeParse(attemptId).success) return nonDisclosingNotFound(correlationId);
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return Response.json({ code: "VALIDATION_FAILED" }, { status: 422, headers });
  }
  try {
    const result = await handleDebin(tenantSlug, attemptId, await request.json(), correlationId);
    if (!result) return nonDisclosingNotFound(correlationId);
    return Response.json(result, { headers });
  } catch (error) {
    if (error instanceof PublicTenantNotFoundError) return nonDisclosingNotFound(correlationId);
    if (error instanceof DebinInvalidAccount || error instanceof z.ZodError || error instanceof SyntaxError)
      return Response.json({ code: "DEBIN_INVALID" }, { status: 422, headers });
    if (error instanceof DebinConflict)
      return Response.json({ code: "DEBIN_CONFLICT" }, { status: 409, headers });
    return Response.json({ code: "DEBIN_UNAVAILABLE" }, { status: 503, headers });
  }
}
