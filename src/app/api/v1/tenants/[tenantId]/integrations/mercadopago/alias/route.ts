import { ZodError } from "zod";
import { administrativeTenantContext } from "@/features/identity/web/tenant-authority";
import {
  AliasOriginUnclear,
  aliasSettings,
  changeAliasSettings,
} from "@/features/payments/application/alias-settings.service";
import { AliasConflict } from "@/features/payments/infrastructure/alias.repository";
import { AliasProviderError } from "@/features/payments/infrastructure/alias.client";
import { integrationErrorResponse } from "@/features/payments/web/integration-http";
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
    const result =
      request.method === "GET"
        ? await aliasSettings(context)
        : await changeAliasSettings(context, await request.json());
    return Response.json(result, { headers });
  } catch (error) {
    if (error instanceof ZodError || error instanceof SyntaxError) {
      return Response.json({ code: "VALIDATION_FAILED" }, { status: 422, headers });
    }
    if (error instanceof AliasProviderError)
      return Response.json({ code: "MP_UNAVAILABLE" }, { status: 503, headers });
    if (error instanceof AliasOriginUnclear)
      return Response.json({ code: "ALIAS_ORIGIN_UNCLEAR" }, { status: 409, headers });
    if (error instanceof AliasConflict)
      return Response.json({ code: "ALIAS_CONFLICT" }, { status: 409, headers });
    return integrationErrorResponse(error, correlationId);
  }
}
export { handle as GET, handle as POST };
