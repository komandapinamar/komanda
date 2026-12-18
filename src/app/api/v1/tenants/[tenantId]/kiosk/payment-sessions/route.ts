import { KioskPaymentService } from "@/features/payments/application/kiosk-payment.service";
import { administrativeTenantContext } from "@/features/identity/web/tenant-authority";
import { kioskPaymentErrorResponse } from "@/features/payments/web/kiosk-payment-http";
import { problemResponse } from "@/lib/http/problem";
import { publicBaseUrl } from "@/lib/config/public-site";
import { correlationIdFromRequest } from "@/lib/observability/request-context";

type RouteContext = { params: Promise<{ tenantId: string }> };

export async function GET(request: Request, route: RouteContext) {
  const correlationId = correlationIdFromRequest(request);
  try {
    const { tenantId } = await route.params;
    const context = await administrativeTenantContext(request, tenantId, correlationId);
    return Response.json({ aliasEnabled: await new KioskPaymentService().aliasEnabled(context) },
      { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return kioskPaymentErrorResponse(error, correlationId);
  }
}

export async function POST(request: Request, route: RouteContext) {
  const correlationId = correlationIdFromRequest(request);
  const idempotencyKey = request.headers.get("idempotency-key")?.trim();
  if (!idempotencyKey) {
    return problemResponse({
      status: 422,
      title: "Validation failed",
      code: "IDEMPOTENCY_KEY_REQUIRED",
      detail: "Idempotency-Key header is required.",
      correlationId,
    });
  }

  try {
    const { tenantId } = await route.params;
    const context = await administrativeTenantContext(
      request,
      tenantId,
      correlationId,
    );
    const baseUrl = publicBaseUrl() || new URL(request.url).origin;
    const session = await new KioskPaymentService().createSession({
      context,
      body: await request.json(),
      idempotencyKey,
      baseUrl,
    });
    return Response.json(session, {
      status: 201,
      headers: { "X-Correlation-Id": correlationId, "Cache-Control": "no-store" },
    });
  } catch (error) {
    return kioskPaymentErrorResponse(error, correlationId);
  }
}
