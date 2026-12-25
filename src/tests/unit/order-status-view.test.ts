import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OrderStatusView } from "@/features/orders/web/OrderStatusView";

function renderOrder(paymentStatus: string | null, fulfillmentStatus = "approved", pin: string | null = "7428") {
  return renderToStaticMarkup(createElement(OrderStatusView, {
    order: { purchaseNumber: "52", paymentStatus, fulfillmentStatus },
    pin,
  }));
}

describe("Order status receipt", () => {
  it.each([
    ["approved", "Pedido recibido"],
    ["preparing", "Estamos preparando tu pedido"],
    ["ready", "Listo para retirar"],
    ["delivered", "Pedido entregado"],
  ])("thanks the customer for a paid order and highlights the %s step", (step, heading) => {
    const html = renderOrder("paid", step);
    expect(html.match(/<h1\b/g)).toHaveLength(1);
    expect(html).toContain("¡Gracias por tu compra!");
    expect(html).toContain("Pago confirmado");
    expect(html).toContain(heading);
    expect(html.match(/aria-current="step"/g)).toHaveLength(1);
    expect(html).toContain("#52");
    expect(html.includes("7428")).toBe(step !== "delivered");
  });

  it.each([
    [null, "approved", "Esperando confirmación de pago"],
    ["pending", "approved", "Esperando confirmación de pago"],
    ["verification_required", "approved", "Estamos verificando tu pago"],
    ["failed", "approved", "No se pudo completar el pago"],
    ["paid", "cancelled", "Pedido cancelado"],
    ["refunded", "cancelled", "Pago devuelto"],
    ["refunded", "delivered", "Pago devuelto"],
  ] as const)("shows no success state or pickup PIN when payment is %s and order is %s", (payment, step, message) => {
    const html = renderOrder(payment, step);
    expect(html).toContain(message);
    expect(html).not.toContain("¡Gracias por tu compra!");
    expect(html).not.toContain("Pago confirmado");
    expect(html).not.toContain('aria-current="step"');
    expect(html).not.toContain("7428");
  });

  it("uses the order number for tracking links without a PIN", () => {
    const html = renderOrder("paid", "ready", null);
    expect(html).toContain("Guardá tu número de compra");
    expect(html).not.toContain("PIN de retiro");
  });

  it("keeps scheduled pickup visible alongside the current step", () => {
    const html = renderToStaticMarkup(createElement(OrderStatusView, {
      order: {
        purchaseNumber: "52", paymentStatus: "paid", fulfillmentStatus: "approved",
        scheduledFor: "2027-03-08T22:30:00.000Z",
      },
    }));
    expect(html).toContain('data-testid="public-order-scheduled-for"');
    expect(html).toContain("19:30");
  });
});
