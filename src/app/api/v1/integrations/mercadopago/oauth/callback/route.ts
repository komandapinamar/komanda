import { MercadoPagoIntegrationService } from "@/features/payments/application/integration.service";
import {
  integrationErrorResponse,
  mercadopagoFailureReason,
} from "@/features/payments/web/integration-http";
import { problemResponse } from "@/lib/http/problem";
import { publicOriginFromRequest } from "@/lib/http/request-origin";
import { correlationIdFromRequest } from "@/lib/observability/request-context";
import { backofficePath } from "@/features/tenancy/web/backoffice-path";

export function redirectTo(request: Request, path: string) {
  const url = new URL(path, publicOriginFromRequest(request));
  if (url.hostname === "localhost" && url.protocol === "https:") {
    url.protocol = "http:";
  }
  return new Response(null, {
    status: 303,
    headers: {
      Location: url.toString(),
      "Cache-Control": "no-store",
    },
  });
}

function callbackProblem(
  correlationId: string,
  problem: { status: number; title: string; code: string },
) {
  const response = problemResponse({ ...problem, correlationId });
  response.headers.set("Cache-Control", "no-store");
  return response;
}

/** Returns the owner to the settings screen with an outcome the panel can
 * explain, instead of leaving them on a raw problem document. */
function settingsRedirect(
  request: Request,
  tenantSlug: string,
  query: { mercadopago: string; reason?: string },
) {
  const target = new URL(
    `${backofficePath(tenantSlug)}/settings`,
    publicOriginFromRequest(request),
  );
  target.searchParams.set("mercadopago", query.mercadopago);
  if (query.reason) {
    target.searchParams.set("reason", query.reason);
  }
  return redirectTo(request, `${target.pathname}${target.search}`);
}

export async function GET(request: Request) {
  const correlationId = correlationIdFromRequest(request);
  const url = new URL(request.url);
  const code = url.searchParams.get("code")?.trim();
  const state = url.searchParams.get("state")?.trim();

  if (!code || !state) {
    return callbackProblem(correlationId, {
      status: 422,
      title: "Validation failed",
      code: "VALIDATION_FAILED",
    });
  }

  const integration = new MercadoPagoIntegrationService();
  try {
    const result = await integration.completeOAuth({
      code,
      state,
      correlationId,
    });
    return settingsRedirect(request, result.tenantSlug, {
      mercadopago: "connected",
    });
  } catch (error) {
    const reason = mercadopagoFailureReason(error);
    if (reason) {
      const tenantSlug = await integration.settingsTenantSlug(state, correlationId).catch(() => null);
      if (tenantSlug) {
        return settingsRedirect(request, tenantSlug, {
          mercadopago: "error",
          reason,
        });
      }
    }
    const response = integrationErrorResponse(error, correlationId);
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}
