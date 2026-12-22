import "server-only";

import { randomInt, randomUUID } from "node:crypto";
import { currentOrderingState } from "@/features/tenancy/application/ordering-state";
import { CartRevalidationError } from "@/features/cart/domain/cart.rules";
import { revalidateCheckout } from "@/features/cart/application/revalidate-checkout";
import { withTenantTransaction } from "@/db/tenant-transaction";
import { CartRepository } from "@/features/cart/infrastructure/cart.repository";
import {
  BusinessClosedError,
  CashOrderCartUnavailableError,
  CartVersionMismatchError,
  OrderConflictError,
  OrderingNotSupportedError,
} from "@/features/orders/application/order-errors";
import {
  createCashOrderSchema,
  type CreateCashOrderResponse,
} from "@/features/orders/domain/cash-order.schemas";
import {
  validateScheduledPickupTime,
} from "@/features/orders/domain/order-scheduling";
import { OrderRepository } from "@/features/orders/infrastructure/order.repository";
import {
  PublicTenantService,
  type PublicTenant,
} from "@/features/tenancy/application/public-tenant.service";
import { IdempotencyService } from "@/lib/idempotency/idempotency.service";
import { createVerifiedTenantContext } from "@/lib/tenant-context/types";

export {
  BusinessClosedError,
  CashOrderCartUnavailableError,
  OrderConflictError,
  OrderingNotSupportedError,
};

function publicContext(tenant: PublicTenant, correlationId: string) {
  return createVerifiedTenantContext({
    tenantId: tenant.id,
    locationId: tenant.locationId,
    correlationId,
    source: "public",
    actor: { kind: "anonymous", tenantSlug: tenant.slug },
  });
}

export class CreateCashOrderService {
  constructor(
    private readonly tenants = new PublicTenantService(),
    private readonly now: () => Date = () => new Date(),
  ) {}

  async create(input: {
    tenantSlug: string;
    cartId: string;
    idempotencyKey: string;
    body: unknown;
    correlationId?: string;
  }): Promise<CreateCashOrderResponse> {
    const request = createCashOrderSchema.parse(input.body);
    const tenant = await this.tenants.resolve(input.tenantSlug);

    if (tenant.preset === "express_retail") {
      throw new OrderingNotSupportedError(
        "El comercio opera en modo autoservicio presencial. Los pedidos web no están habilitados.",
      );
    }

    const correlationId = input.correlationId ?? randomUUID();
    const context = publicContext(tenant, correlationId);

    return withTenantTransaction(context, async (transaction) => {
      const idempotency = new IdempotencyService(transaction);
      const claim = await idempotency.claim({
        tenantId: tenant.id,
        scope: `cash-order:${input.cartId}`,
        key: input.idempotencyKey,
        request,
        retentionSeconds: 60 * 60,
      });

      if (claim.replayed) {
        const cached = claim.body as CreateCashOrderResponse;
        const remaining = Math.max(
          0,
          Math.floor(
            (new Date(cached.expiresAt).getTime() - this.now().getTime()) /
              1000,
          ),
        );
        return {
          ...cached,
          secondsRemaining: remaining,
        };
      }

      const schedule = await currentOrderingState(transaction, tenant);
      if (!schedule) {
        throw new BusinessClosedError(
          "El restaurante no se encuentra aceptando pedidos en este horario.",
        );
      }
      const cartRepo = new CartRepository(transaction, tenant.id);
      const cart = await cartRepo.find(input.cartId);

      if (!cart || cart.expiresAt <= this.now() || cart.status === "expired") {
        throw new CashOrderCartUnavailableError("Cart is unavailable or expired.");
      }

      if (cart.status === "converted") {
        throw new OrderConflictError("Cart is already converted to an order.");
      }

      if (
        request.cartVersion !== undefined &&
        request.cartVersion !== cart.version
      ) {
        throw new CartVersionMismatchError(
          "CART_VERSION_MISMATCH: Cart version is stale.",
        );
      }

      if (cart.lines.length === 0) {
        throw new OrderConflictError("Cart has no items.");
      }

      const now = this.now();
      const scheduledDate = validateScheduledPickupTime(request.scheduledFor, { now, ...schedule });
      try {
        await revalidateCheckout(transaction, cartRepo, tenant, cart, "cash", now);
      } catch (error) {
        if (error instanceof CartRevalidationError) throw new OrderConflictError(error.message);
        throw error;
      }
      const paymentExpiresAt = scheduledDate
        ? new Date(
            Math.max(
              now.getTime() + 60 * 60 * 1000,
              scheduledDate.getTime() + 30 * 60 * 1000,
            ),
          )
        : new Date(now.getTime() + 60 * 60 * 1000);
      const secondsRemaining = Math.max(
        0,
        Math.floor((paymentExpiresAt.getTime() - now.getTime()) / 1000),
      );
      const pickupPin = randomInt(1000, 10000).toString();

      const orderRepo = new OrderRepository(transaction, context);
      const { order } = await orderRepo.createFromCartSnapshot({
        cart,
        source: "storefront_cash",
        paymentStatus: "pending",
        tender: "cash",
        customer: {
          name: request.customer.name,
          phone: request.customer.phone ?? undefined,
          ...(request.customer.whatsappReadyOptIn === true ? { whatsappReadyOptIn: true } : {}),
        },
        notes: request.notes ?? undefined,
        scheduledFor: scheduledDate,
        estimatedReadyAt: scheduledDate ?? undefined,
        idempotencyKey: input.idempotencyKey,
        pickupPin,
        paymentExpiresAt,
      });

      const response: CreateCashOrderResponse = {
        orderId: order.id,
        tenantId: tenant.id,
        purchaseNumber: String(order.purchaseNumber),
        pickupPin: order.pickupPin ?? pickupPin,
        total: order.total,
        paymentStatus: "pending",
        scheduledFor: order.scheduledFor ?? null,
        expiresAt: paymentExpiresAt.toISOString(),
        secondsRemaining,
      };

      await idempotency.complete(claim.recordId, 201, response);

      return response;
    });
  }
}
