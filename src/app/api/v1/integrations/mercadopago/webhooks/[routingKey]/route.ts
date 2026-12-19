import {
  InvalidMercadoPagoWebhookError,
  parseSanitizedMercadoPagoWebhook,
  verifyMercadoPagoWebhook,
} from "@/features/payments/infrastructure/mercadopago-webhook.verifier";
import { ZodError } from "zod";
import {
  MercadoPagoWebhookPaymentMismatchError,
  MercadoPagoWebhookProviderError,
  MercadoPagoWebhookRoutingError,
  receiveMercadoPagoWebhook,
} from "@/features/payments/application/mercadopago-webhook.service";
import { nonDisclosingNotFound, problemResponse } from "@/lib/http/problem";
import { emitMetric } from "@/lib/observability/metrics";
import { correlationIdFromRequest } from "@/lib/observability/request-context";

type RouteContext = { params: Promise<{ routingKey: string }> };

function unauthorized(correlationId: string, reason: string) {
  emitMetric("webhook.ignored", { correlationId, result: "denied", tags: { reason } });
  return problemResponse({
    status: 401,
    title: "Unauthorized",
    code: "WEBHOOK_UNAUTHORIZED",
    correlationId,
  });
}

export async function POST(request: Request, route: RouteContext) {
  const correlationId = correlationIdFromRequest(request);
  const secret = process.env.MERCADOPAGO_WEBHOOK_SECRET?.trim();

  if (!secret) {
    return unauthorized(correlationId, "secret_missing");
  }

  try {
    const { routingKey } = await route.params;
    const payload = await request.json().catch(() => ({}));
    const event = parseSanitizedMercadoPagoWebhook(payload);
    const signature = request.headers.get("x-signature") ?? "";
    const requestId = request.headers.get("x-request-id") ?? "";
    const queryDataId = new URL(request.url).searchParams.get("data.id");
    if (!requestId) return unauthorized(correlationId, "request_id_missing");
    if (!signature) return unauthorized(correlationId, "signature_missing");
    if (queryDataId !== null && queryDataId !== event.resourceId) {
      return unauthorized(correlationId, "resource_mismatch");
    }

    verifyMercadoPagoWebhook({
      signature,
      requestId,
      dataId: queryDataId ?? event.resourceId,
      secret,
    });

    if (event.topic !== "payment") {
      return problemResponse({
        status: 422, title: "Unsupported webhook topic", code: "WEBHOOK_UNSUPPORTED_TOPIC", correlationId,
      });
    }

    const received = await receiveMercadoPagoWebhook({
      routingKey,
      event,
      payload: {
        providerEventId: event.providerEventId,
        resourceId: event.resourceId,
        topic: event.topic,
        action: event.action,
      },
      correlationId,
    });

    return Response.json(
      {
        accepted: true,
        duplicate: received.duplicate,
      },
      {
        status: 200,
        headers: { "X-Correlation-Id": correlationId },
      },
    );
  } catch (error) {
    if (
      error instanceof InvalidMercadoPagoWebhookError ||
      error instanceof SyntaxError ||
      error instanceof ZodError
    ) {
      return unauthorized(correlationId, error instanceof InvalidMercadoPagoWebhookError ? "signature_invalid" : "payload_invalid");
    }

    if (error instanceof MercadoPagoWebhookRoutingError) {
      return nonDisclosingNotFound(correlationId);
    }

    if (error instanceof MercadoPagoWebhookPaymentMismatchError) {
      return problemResponse({
        status: 422, title: "Payment does not match the checkout", code: "WEBHOOK_PAYMENT_MISMATCH", correlationId,
      });
    }

    if (error instanceof MercadoPagoWebhookProviderError) {
      return problemResponse({
        status: 503,
        title: "Payment provider unavailable",
        code: "PAYMENT_PROVIDER_UNAVAILABLE",
        correlationId,
      });
    }

    return problemResponse({
      status: 500,
      title: "Internal Server Error",
      code: "INTERNAL_ERROR",
      correlationId,
    });
  }
}
