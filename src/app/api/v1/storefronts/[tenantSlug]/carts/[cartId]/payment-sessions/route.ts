import { AliasConflict } from "@/features/payments/infrastructure/alias.repository";
import { ZodError } from "zod";
import {
  OrderingNotSupportedError,
  PaymentSessionCartUnavailableError,
  PaymentSessionConflictError,
  PaymentSessionProviderUnavailableError,
  PaymentSessionService,
} from "@/features/payments/application/payment-session.service";
import { PublicTenantNotFoundError } from "@/features/tenancy/application/public-tenant.service";
import { CouponTenderMismatchError } from "@/features/discounts/domain/discount.rules";
import { OrderSchedulingError } from "@/features/orders/domain/order-scheduling";
import {
  IdempotencyConflictError,
  IdempotencyInProgressError,
} from "@/lib/idempotency/idempotency.service";
import { nonDisclosingNotFound, problemResponse } from "@/lib/http/problem";
import { publicOriginFromRequest } from "@/lib/http/request-origin";
import { correlationIdFromRequest } from "@/lib/observability/request-context";

type RouteContext = {
  params: Promise<{ tenantSlug: string; cartId: string }>;
};

function baseUrlFromRequest(request: Request) {
  // Return payers to the host they are buying on (tenant subdomain included),
  // so the cart and session stay on the same origin.
  return new URL(publicOriginFromRequest(request)).origin;
}

function paymentSessionErrorResponse(error: unknown, correlationId: string) {
  if (
    error instanceof PublicTenantNotFoundError ||
    error instanceof PaymentSessionCartUnavailableError
  ) {
    return nonDisclosingNotFound(correlationId);
  }

  if (error instanceof OrderSchedulingError) {
    return problemResponse({
      status: 422,
      title: "Invalid scheduled time",
      code: error.code,
      detail: error.message,
      correlationId,
    });
  }

  if (error instanceof CouponTenderMismatchError) {
    return problemResponse({
      status: 422,
      title: "Coupon tender mismatch",
      code: "COUPON_TENDER_MISMATCH",
      detail: error.message,
      correlationId,
    });
  }

  if (error instanceof OrderingNotSupportedError) {
    return problemResponse({
      status: 422,
      title: "Ordering not supported",
      code: "ORDERING_NOT_SUPPORTED",
      detail:
        error.message ||
        "El comercio opera en modo autoservicio presencial. Los pedidos web no están habilitados.",
      correlationId,
    });
  }

  if (error instanceof ZodError) {
    return problemResponse({
      status: 422,
      title: "Validation failed",
      code: "VALIDATION_FAILED",
      correlationId,
      errors: error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      })),
    });
  }

  if (
    error instanceof AliasConflict ||
    error instanceof PaymentSessionConflictError ||
    error instanceof IdempotencyConflictError ||
    error instanceof IdempotencyInProgressError
  ) {
    return problemResponse({
      status: 409,
      title: "Payment session conflict",
      code: "PAYMENT_SESSION_CONFLICT",
      correlationId,
    });
  }

  if (error instanceof PaymentSessionProviderUnavailableError) {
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

export async function POST(request: Request, context: RouteContext) {
  const correlationId = correlationIdFromRequest(request);
  const idempotencyKey = request.headers.get("idempotency-key")?.trim();

  if (!idempotencyKey) {
    return problemResponse({
      status: 422,
      title: "Validation failed",
      code: "IDEMPOTENCY_KEY_REQUIRED",
      correlationId,
    });
  }

  try {
    const { tenantSlug, cartId } = await context.params;
    const session = await new PaymentSessionService().create({
      tenantSlug,
      cartId,
      idempotencyKey,
      body: await request.json(),
      baseUrl: baseUrlFromRequest(request),
      correlationId,
    });

    return Response.json(session, {
      status: 201,
      headers: { "X-Correlation-Id": correlationId, "Cache-Control": "no-store" },
    });
  } catch (error) {
    return paymentSessionErrorResponse(error, correlationId);
  }
}
