import type { TenantTransaction } from "@/db/tenant-transaction";
import {
  CartRevalidationError,
  moneyToCents,
  revalidateCartSelection,
  type CartSelection,
} from "@/features/cart/domain/cart.rules";
import type { CartRepository } from "@/features/cart/infrastructure/cart.repository";
import {
  calculateDiscountAmounts,
  CouponTenderMismatchError,
  type Tender,
} from "@/features/discounts/domain/discount.rules";
import { DiscountRepository } from "@/features/discounts/infrastructure/discount.repository";
import type { PublicTenant } from "@/features/tenancy/application/public-tenant.service";

type StoredCart = NonNullable<Awaited<ReturnType<CartRepository["find"]>>>;

export async function validateStorefrontLines(
  repository: CartRepository,
  lines: CartSelection[],
  currency: string,
) {
  const selections = await repository.loadSelections(lines, { publishedOnly: true });
  const quantities = new Map<string, number>();
  return lines.map((selection, index) => {
    const catalog = selections[index];
    // Only authenticated terminals may supply a scale subtotal.
    if (!catalog || catalog.itemType === "weighted" || catalog.currency !== currency) {
      throw new CartRevalidationError("Catalog resource is unavailable.");
    }
    for (const { itemId, units, available } of catalog.trackedItems ?? []) {
      const quantity = (quantities.get(itemId) ?? 0) + selection.quantity * units;
      if (quantity > available) throw new CartRevalidationError("Insufficient stock.");
      quantities.set(itemId, quantity);
    }
    return { catalog, validated: revalidateCartSelection(selection, catalog) };
  });
}

export async function revalidateCheckout(
  transaction: TenantTransaction,
  repository: CartRepository,
  tenant: PublicTenant,
  cart: StoredCart,
  tender: Tender,
  now: Date,
) {
  if (cart.currency !== tenant.currency || cart.locationId !== tenant.locationId) {
    throw new CartRevalidationError("Cart location or currency changed.");
  }
  const requests = cart.lines.map((line): CartSelection => {
    const resourceId = line.itemId ?? line.comboId;
    if (!resourceId) throw new CartRevalidationError("Cart line has no catalog resource.");
    return {
      kind: line.itemId ? "item" : "combo",
      resourceId,
      quantity: line.quantity,
      optionIds: line.options.map((option) => option.addonOptionId),
    };
  });
  const selections = await validateStorefrontLines(repository, requests, tenant.currency);
  const lines = cart.lines.map((line, index) => {
    const { catalog, validated } = selections[index];
    const lineTotalCents = validated.unitPriceCents * line.quantity;
    const options = new Map(validated.options.map((option) => [option.optionId, option]));
    if (
      catalog.kind !== requests[index].kind ||
      validated.unitPriceCents !== moneyToCents(line.unitPriceSnapshot) ||
      lineTotalCents !== moneyToCents(line.lineTotal) ||
      options.size !== line.options.length ||
      line.options.some((option) => {
        const current = options.get(option.addonOptionId);
        return current?.groupId !== option.addonGroupId ||
          moneyToCents(current.priceDelta) !== moneyToCents(option.priceDeltaSnapshot);
      })
    ) {
      throw new CartRevalidationError("Cart price or add-ons changed.");
    }
    return {
      id: line.id,
      resourceId: catalog.id,
      categoryId: catalog.categoryId,
      unitPriceCents: validated.unitPriceCents,
      quantity: line.quantity,
      lineTotalCents,
    };
  });
  const subtotal = lines.reduce((sum, line) => sum + line.lineTotalCents, 0);
  let discount = 0;
  if (cart.appliedDiscountCodeId) {
    const coupon = await new DiscountRepository(transaction, tenant.id)
      .findById(cart.appliedDiscountCodeId);
    if (!coupon) throw new CartRevalidationError("El cupón aplicado ya no está disponible.");
    const result = calculateDiscountAmounts({ lines, coupon, now, tender });
    if (result.ineligibilityReason === "COUPON_TENDER_MISMATCH") {
      throw new CouponTenderMismatchError();
    }
    if (!result.isEligible) {
      throw new CartRevalidationError("El cupón aplicado ya no es válido. Quitá el cupón y reintentá.");
    }
    discount = result.discountTotalCents;
  }
  if (
    subtotal !== moneyToCents(cart.subtotal) ||
    discount !== moneyToCents(cart.discountTotal) ||
    subtotal - discount !== moneyToCents(cart.total)
  ) {
    throw new CartRevalidationError("El total del pedido cambió. Revisá el carrito.");
  }
}
