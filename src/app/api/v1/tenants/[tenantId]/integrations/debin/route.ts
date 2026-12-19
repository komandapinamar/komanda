import { ZodError } from "zod";
import { administrativeTenantContext } from "@/features/identity/web/tenant-authority";
import { debinSettings } from "@/features/payments/application/debin.service";
import { DebinConflict } from "@/features/payments/domain/debin";
import { TenantAccessDeniedError } from "@/features/identity/application/session.service";
import { nonDisclosingNotFound } from "@/lib/http/problem";
import { correlationIdFromRequest } from "@/lib/observability/request-context";

type Route = { params: Promise<{ tenantId: string }> };

async function handle(request: Request, route: Route) {
  const correlationId = correlationIdFromRequest(request);
  const headers = { "Cache-Control": "no-store", "X-Correlation-Id": correlationId };
  try {
    const { tenantId } = await route.params;
    const context = await administrativeTenantContext(request, tenantId, correlationId);
    if (request.method === "POST" && !request.headers.get("content-type")?.startsWith("application/json")) {
      return Response.json({ code: "VALIDATION_FAILED" }, { status: 422, headers });
    }
    const result = await debinSettings(context, request.method === "POST" ? await request.json() : undefined);
    return Response.json(result, { headers });
  } catch (error) {
    if (error instanceof ZodError || error instanceof SyntaxError)
      return Response.json({ code: "VALIDATION_FAILED" }, { status: 422, headers });
    if (error instanceof DebinConflict)
      return Response.json({ code: "DEBIN_CONFLICT" }, { status: 409, headers });
    if (error instanceof TenantAccessDeniedError || (error instanceof Error && error.message === "INVALID_SESSION")) {
      return nonDisclosingNotFound(correlationId);
    }
    return Response.json({ code: "DEBIN_UNAVAILABLE" }, { status: 503, headers });
  }
}
export { handle as GET, handle as POST };
