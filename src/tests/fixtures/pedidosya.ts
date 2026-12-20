import { randomUUID } from "node:crypto";
import { SignJWT } from "jose";

const stagingOrigin = "https://integration-middleware.stg.restaurant-partners.com";

export function dispatchFixture(productId: string, restaurantId = "platform-1") {
  const token = randomUUID();
  const callback = stagingOrigin + "/v2/order/status/" + token;
  return {
    code: "py-45821",
    shortCode: "45821",
    token,
    createdAt: new Date().toISOString(),
    test: false,
    preOrder: false,
    platformRestaurant: { id: restaurantId },
    localInfo: { platformKey: "PY_AR" },
    customer: { firstName: "Prueba", lastName: "Komanda" },
    comments: { customerComment: "Sin cubiertos" },
    payment: { status: "paid", type: "online" },
    expiryDate: new Date(Date.now() + 300_000).toISOString(),
    expeditionType: "delivery",
    delivery: { riderPickupTime: new Date(Date.now() + 1_200_000).toISOString() },
    price: { grandTotal: "2500.00", collectFromCustomer: "0.00" },
    products: [
      {
        quantity: "2",
        remoteCode: productId,
        name: "Hamburguesa",
        unitPrice: "1250.00",
        paidPrice: "2500.00",
        comment: "Sin cebolla",
        selectedToppings: [{ name: "Queso", price: "0.00", quantity: 1, children: [] }],
      },
    ],
    discounts: [],
    vouchers: [],
    corporateTaxId: "",
    callbackUrls: {
      orderAcceptedUrl: callback,
      orderRejectedUrl: callback,
      orderPreparedUrl: stagingOrigin + "/v2/orders/" + token + "/preparation-completed",
      orderPickedUpUrl: callback,
    },
  };
}

export async function pluginRequest(
  body: unknown,
  secret: string,
  service = "middleware",
  method = "POST",
) {
  const token = await new SignJWT({ service })
    .setProtectedHeader({ alg: "HS512" })
    .setExpirationTime("5m")
    .sign(new TextEncoder().encode(secret));
  return new Request("https://komanda.example.test", {
    method,
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}
