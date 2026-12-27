import { z } from "zod";
import { manualInvoice } from "@/features/billing/application/manual-invoice.service";
import { invoiceConfirmation, InvoiceError } from "@/features/billing/domain/manual-invoice";
import { administrativeTenantContext } from "@/features/identity/web/tenant-authority";
import { bearerToken } from "@/features/identity/web/session-cookie";
import { orderErrorResponse } from "@/features/orders/web/order-http";
import { nonDisclosingNotFound, problemResponse } from "@/lib/http/problem";
import { correlationIdFromRequest } from "@/lib/observability/request-context";

type RouteContext = { params: Promise<{ tenantId: string; orderId: string }> };

async function handle(request: Request, route: RouteContext, issue: boolean) {
  const correlationId = correlationIdFromRequest(request);
  try {
    const { tenantId, orderId } = await route.params;
    if (!z.uuid().safeParse(tenantId).success || !z.uuid().safeParse(orderId).success) {
      return nonDisclosingNotFound(correlationId);
    }
    if (!bearerToken(request)) {
      return problemResponse({ status: 401, title: "Unauthorized", code: "INVALID_SESSION", correlationId });
    }
    const context = await administrativeTenantContext(request, tenantId.toLowerCase(), correlationId, "android");
    const confirmation = issue ? invoiceConfirmation.parse(await request.json().catch(() => null)) : undefined;
    const data = await manualInvoice(context, orderId.toLowerCase(), confirmation);
    return Response.json(data, { headers: { "Cache-Control": "no-store", "X-Correlation-Id": correlationId } });
  } catch (error) {
    if (error instanceof InvoiceError) {
      return problemResponse({ status: error.status, title: error.message, code: error.code, correlationId });
    }
    return orderErrorResponse(error, correlationId);
  }
}

export function GET(request: Request, route: RouteContext) {
  return handle(request, route, false);
}

export function POST(request: Request, route: RouteContext) {
  return handle(request, route, true);
}
