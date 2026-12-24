import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import CheckoutPayPage from "@/app/(shop)/checkout/pay/page";
import { buildCheckoutPayload } from "@/features/shop/checkout/components/checkout-payload";
import { createCashOrder } from "@/features/shop/payments/cash-order.client";
import { createPaymentSession } from "@/features/shop/payments/payment-session.client";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/features/shop/cart/context/cart.context", () => ({
  useCart: () => ({ isHydrated: true, snapshot: [{ quantity: 1 }], tenantSlug: "cafe" }),
}));

describe("checkout without order-ready alerts", () => {
  const customer = { name: "Ana", phone: "1123456789" };
  const previousCustomer = { ...customer, whatsappReadyOptIn: true };

  it("asks for a name without requesting a phone number or offering alerts", () => {
    const html = renderToStaticMarkup(createElement(CheckoutPayPage));
    expect(html).toContain('autoComplete="name"');
    expect(html).not.toMatch(/type="tel"|autocomplete="tel"|Celular|Teléfono|WhatsApp|Avisarme|recibir avisos/i);
  });

  it("drops previous consent when preparing a new checkout", () => {
    const payload = buildCheckoutPayload({
      cartId: "cart-1", customer: previousCustomer, notes: "",
    });
    expect(payload.customer).toEqual(customer);
  });

  it.each(["cash", "mercadopago"])("does not send previous consent for %s", async (method) => {
    const request = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      Response.json({
        orderId: "order-1",
        paymentAttemptId: "attempt-1",
        preferenceId: "preference-1",
        redirectUrl: "https://example.org/checkout",
      }),
    );
    const payload = { cartId: "cart-1", customer: previousCustomer };
    if (method === "cash") await createCashOrder("cafe", payload);
    else await createPaymentSession("cafe", payload);

    const body = JSON.parse(String(request.mock.calls[0][1]?.body));
    expect(body.customer).toEqual(customer);
  });
});
