import type { OfficialCart } from "@/types/types";

export type CheckoutHandoff = {
  slug: string;
  cart: OfficialCart;
  receivedAt: number;
};

// Lives only inside this shop's mounted CartProvider. A reload, different shop,
// different cart, or an expired response must go back to the server.
export function freshCheckoutCart(
  handoff: CheckoutHandoff | null,
  slug: string,
  id: string,
  now = Date.now(),
) {
  if (!handoff || handoff.slug !== slug || handoff.cart.id !== id) return null;
  if (now < handoff.receivedAt || now - handoff.receivedAt >= 15_000) return null;
  const expires = Date.parse(handoff.cart.expiresAt ?? "");
  return expires > now ? handoff.cart : null;
}
