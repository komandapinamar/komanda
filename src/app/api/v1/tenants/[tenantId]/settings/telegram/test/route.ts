import { administrativeTenantContext } from "@/features/identity/web/tenant-authority";
import {
  queueTelegramTest,
  TelegramTestRateLimitError,
  TelegramUnavailableError,
} from "@/features/tenancy/application/telegram-cash-alerts.service";
import { settingsVersionFromRequest, tenantSettingsErrorResponse } from "@/features/tenancy/web/tenant-settings-http";
import { problemResponse } from "@/lib/http/problem";
import { correlationIdFromRequest } from "@/lib/observability/request-context";

type RouteContext = { params: Promise<{ tenantId: string }> };

export async function POST(request: Request, route: RouteContext) {
  const correlationId = correlationIdFromRequest(request);
  try {
    const { tenantId } = await route.params;
    const context = await administrativeTenantContext(request, tenantId, correlationId);
    await queueTelegramTest(context, settingsVersionFromRequest(request));
    return Response.json({ queued: true }, {
      status: 202,
      headers: { "Cache-Control": "no-store", "X-Correlation-Id": correlationId },
    });
  } catch (error) {
    if (error instanceof TelegramTestRateLimitError) {
      return problemResponse({ status: 429, title: "Telegram test rate limit", code: "TELEGRAM_TEST_RATE_LIMIT", correlationId });
    }
    if (error instanceof TelegramUnavailableError) {
      return problemResponse({ status: 503, title: "Telegram unavailable", code: "TELEGRAM_UNAVAILABLE", correlationId });
    }
    return tenantSettingsErrorResponse(error, correlationId);
  }
}
