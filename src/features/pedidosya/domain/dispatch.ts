import { z } from "zod";
import { centsToMoney, moneyToCents } from "@/features/cart/domain/cart.rules";
import type { PedidosYaInfo } from "./types";

const amount = z
  .string()
  .regex(/^\d{1,10}(?:\.\d{1,2})?$/)
  .transform((value) => centsToMoney(moneyToCents(value)));
const optionalAmount = z
  .union([amount, z.literal("")])
  .nullish()
  .transform((value) => value || undefined);
const time = z
  .union([z.iso.datetime({ offset: true }), z.literal("")])
  .nullish()
  .transform((value) => value || undefined);
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => value.replace(/[\u0000-\u001f\u007f]/g, " ").trim());
const quantity = z
  .union([z.number(), z.string().regex(/^\d{1,4}$/)])
  .transform(Number)
  .pipe(z.number().int().min(1).max(9999));

const topping = z.object({
  name: text(300).pipe(z.string().min(1)),
  price: optionalAmount,
  quantity: quantity.default(1),
});
type Topping = z.infer<typeof topping> & { children?: Topping[] | null };
function toppings(depth: number): z.ZodType<Topping> {
  return topping.extend({
    children:
      depth > 0
        ? z
            .array(toppings(depth - 1))
            .max(100)
            .nullish()
        : z.array(z.never()).max(0).nullish(),
  });
}

const product = z.object({
  name: text(300).pipe(z.string().min(1)),
  quantity,
  remoteCode: text(255).nullish(),
  unitPrice: amount,
  paidPrice: amount,
  comment: text(2048).nullish(),
  selectedToppings: z.array(toppings(5)).max(100).nullish(),
});

const callback = z.string().max(2048).nullish();
export const dispatchSchema = z
  .object({
    token: z
      .string()
      .min(1)
      .max(512)
      .regex(/^[^\s/?#\\]+$/),
    code: text(255).pipe(z.string().min(1)),
    shortCode: text(255).nullish(),
    platformRestaurant: z.object({ id: z.string().min(1).max(150) }),
    localInfo: z.object({ platformKey: z.string().nullish() }).nullish(),
    payment: z.object({ status: z.enum(["paid", "pending"]) }),
    test: z.boolean(),
    preOrder: z.boolean().default(false),
    expiryDate: time,
    expeditionType: z.enum(["pickup", "delivery"]),
    comments: z.object({ customerComment: text(2048).nullish() }).nullish(),
    customer: z
      .object({
        firstName: text(255).nullish(),
        lastName: text(255).nullish(),
        mobilePhone: text(64).nullish(),
      })
      .nullish(),
    pickup: z.object({ pickupTime: time }).nullish(),
    delivery: z
      .object({
        expectedDeliveryTime: time,
        riderPickupTime: time,
        address: z
          .object({
            street: text(255).nullish(),
            number: text(255).nullish(),
            flatNumber: text(255).nullish(),
            floor: text(255).nullish(),
            city: text(255).nullish(),
            building: text(255).nullish(),
            entrance: text(255).nullish(),
            deliveryInstructions: text(2048).nullish(),
          })
          .nullish(),
      })
      .nullish(),
    price: z.object({
      grandTotal: amount,
      collectFromCustomer: optionalAmount,
      payRestaurant: optionalAmount,
      discountAmountTotal: optionalAmount,
    }),
    products: z.array(product).min(1).max(200),
    callbackUrls: z
      .object({
        orderAcceptedUrl: callback,
        orderRejectedUrl: callback,
        orderPreparedUrl: callback,
        orderPickedUpUrl: callback,
      })
      .nullish(),
  })
  .refine((order) => order.expeditionType === "pickup" || Boolean(order.delivery))
  .refine((order) => order.products.reduce((sum, p) => sum + moneyToCents(p.paidPrice), 0) < 1e12);

export type Dispatch = z.infer<typeof dispatchSchema>;

export function orderInfo(order: Dispatch, printVia: PedidosYaInfo["printVia"]): PedidosYaInfo {
  const delivery =
    order.expeditionType === "pickup"
      ? "pickup"
      : order.delivery?.riderPickupTime
        ? "rider"
        : "vendor";
  const address = delivery === "vendor" ? order.delivery?.address : null;
  return {
    code: order.code,
    shortCode: order.shortCode || undefined,
    preOrder: order.preOrder,
    test: order.test,
    expiresAt: order.expiryDate,
    promisedAt:
      delivery === "pickup"
        ? order.pickup?.pickupTime
        : (order.delivery?.riderPickupTime ?? order.delivery?.expectedDeliveryTime),
    delivery,
    address: address
      ? [
          [address.street, address.number].filter(Boolean).join(" "),
          address.building,
          address.entrance,
          address.floor && "Piso " + address.floor,
          address.flatNumber && "Depto. " + address.flatNumber,
          address.city,
          address.deliveryInstructions,
        ]
          .filter(Boolean)
          .join(", ") || undefined
      : undefined,
    collectFromCustomer: order.price.collectFromCustomer,
    payRestaurant: order.price.payRestaurant,
    printVia,
  };
}

export function orderOptions(
  options: Topping[] = [],
  parent = "",
  units = 1,
): {
  nameSnapshot: string;
  quantity: number;
  priceDeltaSnapshot: string;
  addonOptionId: null;
  addonGroupId: null;
}[] {
  return options.flatMap((option) => {
    const nameSnapshot = parent + option.name;
    const count = units * option.quantity;
    if (count > 2_147_483_647) throw new InvalidDispatch();
    return [
      {
        nameSnapshot,
        quantity: count,
        priceDeltaSnapshot: option.price ?? "0.00",
        addonOptionId: null,
        addonGroupId: null,
      },
      ...orderOptions(option.children ?? [], nameSnapshot + " / ", count),
    ];
  });
}

export class InvalidDispatch extends Error {}
