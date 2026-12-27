import { administrativeTenantContext } from "@/features/identity/web/tenant-authority";
import {
  changeTelegramLink,
  TelegramUnavailableError,
} from "@/features/tenancy/application/telegram-cash-alerts.service";
import {
  settingsVersionFromRequest,
  tenantSettingsErrorResponse,
} from "@/features/tenancy/web/tenant-settings-http";
import { problemResponse } from "@/lib/http/problem";
import { correlationIdFromRequest } from "@/lib/observability/request-context";

type RouteContext = { params: Promise<{ tenantId: string }> };

async function change(request: Request, route: RouteContext, action: "link" | "unlink") {
  const correlationId = correlationIdFromRequest(request);
  try {
    const { tenantId } = await route.params;
    const context = await administrativeTenantContext(request, tenantId, correlationId);
    const result = await changeTelegramLink(context, settingsVersionFromRequest(request), action);
    return Response.json(result, {
      headers: { "Cache-Control": "no-store", "X-Correlation-Id": correlationId },
    });
  } catch (error) {
    if (error instanceof TelegramUnavailableError) {
      return problemResponse({ status: 503, title: "Telegram unavailable", code: "TELEGRAM_UNAVAILABLE", correlationId });
    }
    return tenantSettingsErrorResponse(error, correlationId);
  }
}

export function POST(request: Request, route: RouteContext) {
  return change(request, route, "link");
}

export function DELETE(request: Request, route: RouteContext) {
  return change(request, route, "unlink");
}
