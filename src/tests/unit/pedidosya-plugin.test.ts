import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SignJWT } from "jose";
import { dispatchFixture, pluginRequest } from "@/tests/fixtures/pedidosya";
import { integrationConfig, stagingOrigin } from "@/features/pedidosya/infrastructure/config";
import {
  trustedCallback,
  verifyPluginRequest,
  updateRemoteOrder,
  updateAvailability,
} from "@/features/pedidosya/infrastructure/middleware";
import { dispatchSchema, orderInfo, orderOptions } from "@/features/pedidosya/domain/dispatch";
import { buildCatalog } from "@/features/pedidosya/domain/catalog";
import { planAction } from "@/features/pedidosya/domain/actions";
import type { PedidosYaOrder } from "@/features/pedidosya/domain/types";
import { orderStage, aggregateKitchenProducts } from "@/features/orders/web/order-workflow";
import type { AdminDashboardOrder } from "@/types/types";

const mapping = {
  tenantId: randomUUID(),
  locationId: randomUUID(),
  chainCode: "komanda",
  remoteId: "py-1",
  platformRestaurantId: "platform-1",
  flow: "direct",
};
const secret = randomUUID() + randomUUID();

beforeEach(() => {
  vi.stubEnv("KOMANDA_ENV", "test");
  vi.stubEnv("PEDIDOSYA_VENDORS", JSON.stringify([mapping]));
  vi.stubEnv("PEDIDOSYA_PUBLIC_ORIGIN", "https://komanda.example.test");
  vi.stubEnv("PEDIDOSYA_USERNAME", randomUUID());
  vi.stubEnv("PEDIDOSYA_PASSWORD", randomUUID());
  vi.stubEnv("PEDIDOSYA_SECRET", secret);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("PedidosYa trust boundaries", () => {
  it("fails closed without keys, without a unique mapping or with an unsafe public URL", () => {
    expect(integrationConfig()?.vendors[0]).toMatchObject({
      printVia: "pos",
      catalog: false,
      availability: false,
    });
    expect(integrationConfig({ ...process.env, PEDIDOSYA_SECRET: "" })).toBeNull();
    expect(
      integrationConfig({ ...process.env, PEDIDOSYA_PUBLIC_ORIGIN: "http://localhost" }),
    ).toBeNull();
    for (const vendors of [
      "{",
      [mapping, { ...mapping, tenantId: randomUUID() }],
      [{ ...mapping, availability: true }],
      [{ ...mapping, chainCode: "../other" }],
    ]) {
      vi.stubEnv("PEDIDOSYA_VENDORS", JSON.stringify(vendors));
      expect(integrationConfig()).toBeNull();
    }
  });

  it("isolates staging from production, including explicit production consent", () => {
    vi.stubEnv("PEDIDOSYA_API_ORIGIN", "https://assigned.example.test");
    expect(integrationConfig()?.origin).toBe(stagingOrigin);
    vi.stubEnv("KOMANDA_ENV", "prod");
    vi.stubEnv("PEDIDOSYA_PRODUCTION_ENABLED", "false");
    expect(integrationConfig()).toBeNull();
    vi.stubEnv("PEDIDOSYA_PRODUCTION_ENABLED", "true");
    expect(integrationConfig()?.origin).toBe("https://assigned.example.test");
    vi.stubEnv("PEDIDOSYA_API_ORIGIN", stagingOrigin);
    expect(integrationConfig()).toBeNull();
  });

  it("rejects forged, expired, wrong-service and wrong-algorithm authorization", async () => {
    const verify = (request: Request) => verifyPluginRequest(request, integrationConfig()!);
    expect(await verify(new Request(stagingOrigin))).toBe(false);
    expect(await verify(await pluginRequest({}, randomUUID() + randomUUID()))).toBe(false);
    expect(await verify(await pluginRequest({}, secret, "other"))).toBe(false);
    for (const [alg, exp] of [
      ["HS256", "5m"],
      ["HS512", "-5m"],
    ]) {
      const jwt = await new SignJWT({ service: "middleware" })
        .setExpirationTime(exp)
        .setProtectedHeader({ alg })
        .sign(new TextEncoder().encode(secret));
      expect(
        await verify(new Request(stagingOrigin, { headers: { Authorization: "Bearer " + jwt } })),
      ).toBe(false);
    }
    expect(await verify(await pluginRequest({}, secret))).toBe(true);
  });

  it("only sends credentials to the assigned endpoint for this order", async () => {
    const url = stagingOrigin + "/v2/order/status/current";
    for (const candidate of [
      "https://other.example.test/v2/order/status/current",
      url + "/extra",
      url.replace("https:", "http:"),
      url.replace("//", "//user:password@"),
      url + "#fragment",
      url.replace("current", "other"),
      url.replace("current", "%2F"),
      stagingOrigin + "/v2/login",
    ]) {
      expect(() => trustedCallback(candidate, stagingOrigin, "accept", "current")).toThrow();
    }
    expect(() => trustedCallback(url, stagingOrigin, "ready", "current")).toThrow();
    expect(trustedCallback(url, stagingOrigin, "accept", "current")).toBe(url);
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await expect(
      updateRemoteOrder(
        integrationConfig()!,
        "https://other.example.test/v2/order/status/current",
        randomUUID(),
        {
          type: "picked_up",
          attempts: 1,
          id: randomUUID(),
          startedAt: new Date().toISOString(),
        },
      ),
    ).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("renews expired credentials on one 401 without following redirects", async () => {
    const config = integrationConfig()!;
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ access_token: "first", expires_in: 1800 }))
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ access_token: "second", expires_in: 1800 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetch);
    await updateRemoteOrder(
      config,
      stagingOrigin + "/v2/orders/token/preparation-completed",
      randomUUID(),
      {
        type: "ready",
        attempts: 1,
        id: randomUUID(),
        startedAt: new Date().toISOString(),
      },
    );
    expect(fetch.mock.calls.map(([, init]) => init.redirect)).toEqual(Array(4).fill("error"));
    expect(fetch.mock.calls[0][1].body.get("grant_type")).toBe("client_credentials");
    expect(fetch.mock.calls[1][1].headers.Authorization).toBe("Bearer first");
    expect(fetch.mock.calls[3][1].headers.Authorization).toBe("Bearer second");
    expect(fetch.mock.calls[3][1].body).toBeUndefined();
  });

  it("never forces a shop to reopen when the platform forbids it", async () => {
    const config = integrationConfig()!;
    const vendor = { ...config.vendors[0], availability: true, platformKey: "PY_AR" };
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ access_token: "token", expires_in: 1800 }))
      .mockResolvedValueOnce(
        Response.json([
          {
            platformKey: "PY_AR",
            platformRestaurantId: vendor.platformRestaurantId,
            availabilityState: "CLOSED",
            availabilityStates: ["OPEN"],
            changeable: false,
          },
        ]),
      );
    vi.stubGlobal("fetch", fetch);
    await expect(updateAvailability(config, vendor, true)).rejects.toThrow();
    expect(fetch.mock.calls.map(([, init]) => init.method)).toEqual(["POST", "GET"]);
  });
});

describe("PedidosYa operations", () => {
  it("preserves item choices, bounds quantities and neutralizes control codes in tickets", () => {
    const input = dispatchFixture(randomUUID());
    input.products[0].name = "Papas\u001b\u0000";
    expect(dispatchSchema.parse(input).products[0].name).toBe("Papas");
    expect(
      orderOptions([
        {
          name: "Combo",
          quantity: 2,
          price: undefined,
          children: [{ name: "Queso", price: undefined, quantity: 3 }],
        },
      ])[1],
    ).toMatchObject({ nameSnapshot: "Combo / Queso", quantity: 6, priceDeltaSnapshot: "0.00" });
    input.products[0].quantity = "-1";
    expect(dispatchSchema.safeParse(input).success).toBe(false);
    input.products[0].quantity = "1";
    input.products[0].unitPrice = "1e5";
    expect(dispatchSchema.safeParse(input).success).toBe(false);
  });

  it("limits customer delivery details to vendor delivery and preserves preorder time", () => {
    const input = dispatchFixture(randomUUID());
    const address = { street: "Calle", number: "34", floor: "1", deliveryInstructions: "Timbre" };
    const own = dispatchSchema.parse({ ...input, delivery: { ...input.delivery, address } });
    expect(orderInfo(own, "pos").address).toBeUndefined();
    const vendor = dispatchSchema.parse({
      ...input,
      preOrder: true,
      delivery: { address, expectedDeliveryTime: input.delivery.riderPickupTime },
    });
    const info = orderInfo(vendor, "pos");
    expect(info.address).toBe("Calle 34, Piso 1, Timbre");
    const data: PedidosYaOrder = {
      info,
      remoteId: "pos",
      platformRestaurantId: "platform",
      reserved: {},
      callbacks: {},
    };
    expect(
      planAction(
        data,
        "awaiting_acceptance",
        { fulfillmentStatus: "preparing", preparationMinutes: 5 },
        new Date(),
      ).acceptanceTime,
    ).toBe(info.promisedAt);
    expect(() =>
      planAction(
        data,
        "awaiting_acceptance",
        { fulfillmentStatus: "preparing" },
        new Date(input.expiryDate),
      ),
    ).toThrow();
  });

  it("keeps pending and test orders out of the kitchen and admits external handoff payment", () => {
    const order = {
      id: "py-1",
      source: "pedidosya",
      status: "awaiting_acceptance",
      paymentStatus: "pending",
      pedidosYa: { test: false },
      lines: [{ name: "Pizza", quantity: 2 }],
    } as AdminDashboardOrder;
    expect(orderStage(order)).toBe("acceptance");
    expect(aggregateKitchenProducts([order])).toEqual([]);
    order.status = "preparing";
    expect(aggregateKitchenProducts([order])[0].totalQuantity).toBe(2);
    order.pedidosYa!.test = true;
    expect(aggregateKitchenProducts([order])).toEqual([]);
  });

  it("applies channel markup to products and toppings exactly once using stable IDs", () => {
    const product = {
      id: "pizza",
      category: "Comida",
      categoryId: "food",
      name: "Pizza",
      price: "1000.00",
      active: false,
      currency: "ARS",
      imageUrl: "http://internal.invalid/image",
      groups: [
        {
          id: "size",
          name: "Tamaño",
          minimum: 1,
          maximum: 1,
          options: [{ id: "large", name: "Grande", active: true, price: "100.05" }],
        },
      ],
    };
    const { items } = buildCatalog([product], 10);
    expect(items.pizza).toMatchObject({
      price: "1100.00",
      active: false,
      toppings: { size: { type: "Topping" } },
    });
    expect(items.large).toMatchObject({ price: "110.06" });
    expect(items.size).toMatchObject({ quantity: { minimum: 1, maximum: 1 } });
    expect(items.food).toMatchObject({ type: "Category", products: { pizza: { id: "pizza" } } });
    expect(items.delivery).toMatchObject({ type: "Menu", menuType: "DELIVERY" });
    expect(items.pizza.images).toBeUndefined();
    expect(product.price).toBe("1000.00");
  });
});
