import "server-only";
import { jwtVerify } from "jose";
import { z } from "zod";
import type { Integration, Vendor } from "./config";
import type { Action, PendingAction } from "../domain/types";

export async function verifyPluginRequest(request: Request, config: Integration) {
  const token = /^Bearer ([^\s]+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token) return false;
  try {
    const result = await jwtVerify(token, new TextEncoder().encode(config.secret), {
      algorithms: ["HS512"],
    });
    return result.payload.service === "middleware";
  } catch {
    return false;
  }
}

// Never forward a credential to a URL selected by the order sender.
export function trustedCallback(
  value: string,
  origin: string,
  action: Action,
  expectedToken?: string,
) {
  const url = new URL(value);
  const pattern =
    action === "ready"
      ? /^\/v2\/orders\/([^/]+)\/preparation-completed\/?$/
      : /^\/v2\/order\/status\/([^/]+)\/?$/;
  const match = pattern.exec(url.pathname);
  const token = match && decodeURIComponent(match[1]);
  if (
    url.origin !== origin ||
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.hash ||
    !token ||
    /[\s/?#\\]/.test(token) ||
    (expectedToken !== undefined && expectedToken !== token)
  ) {
    throw new Error("Invalid PedidosYa callback");
  }
  return url.href;
}

const loginSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive(),
});
let cached: { username: string; origin: string; token: string; validUntil: number } | undefined;

export class MiddlewareError extends Error {
  constructor(
    readonly retryable: boolean,
    readonly cancelled = false,
  ) {
    super("PedidosYa did not confirm the request");
  }
}

async function login(config: Integration) {
  if (
    cached &&
    cached.origin === config.origin &&
    cached.username === config.username &&
    cached.validUntil > Date.now()
  )
    return cached.token;

  const response = await fetch(config.origin + "/v2/login", {
    method: "POST",
    body: new URLSearchParams({
      username: config.username,
      password: config.password,
      grant_type: "client_credentials",
    }),
    signal: AbortSignal.timeout(4_000),
    redirect: "error",
    cache: "no-store",
  });
  if (!response.ok) throw new MiddlewareError(response.status >= 500 || response.status === 429);
  const result = loginSchema.parse(await response.json());
  cached = {
    origin: config.origin,
    username: config.username,
    token: result.access_token,
    validUntil: Date.now() + (result.expires_in - 60) * 1000,
  };
  return cached.token;
}

// The optional preflight authenticates without exposing the access token to
// the caller or sending a catalog, order update or availability change.
export async function verifyMiddlewareLogin(config: Integration) {
  await login(config);
}

async function send(
  config: Integration,
  url: string,
  method: "GET" | "POST" | "PUT",
  body?: unknown,
) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await login(config);
    const response = await fetch(url, {
      method,
      headers: {
        Authorization: "Bearer " + token,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(6_000),
      redirect: "error",
      cache: "no-store",
    });
    if (response.status === 401 && attempt === 0) {
      cached = undefined;
      continue;
    }
    if (response.ok) return response;
    const state =
      response.status === 409 ? (await response.json().catch(() => null))?.currentState : undefined;
    throw new MiddlewareError(
      response.status >= 500 ||
        response.status === 408 ||
        response.status === 429 ||
        state === "ASSIGNED_TO_TRANSPORT" ||
        state === "WAITING_FOR_ACKNOWLEDGEMENT",
      state === "CANCELLED",
    );
  }
  throw new MiddlewareError(false);
}

export async function updateRemoteOrder(
  config: Integration,
  url: string,
  orderId: string,
  action: PendingAction,
) {
  const body =
    action.type === "accept"
      ? { status: "order_accepted", remoteOrderId: orderId, acceptanceTime: action.acceptanceTime }
      : action.type === "reject"
        ? { status: "order_rejected", reason: action.reason }
        : action.type === "picked_up"
          ? { status: "order_picked_up" }
          : undefined;
  await send(config, trustedCallback(url, config.origin, action.type), "POST", body);
}

export async function submitCatalog(
  config: Integration,
  vendor: Vendor,
  requestId: string,
  catalog: unknown,
) {
  const response = await send(
    config,
    config.origin + "/v2/chains/" + vendor.chainCode + "/catalog",
    "PUT",
    {
      vendors: [vendor.remoteId],
      catalog,
      callbackUrl: config.pluginUrl + "/catalog/" + vendor.remoteId + "/" + requestId,
    },
  );
  return z.object({ catalogImportId: z.string().min(1) }).parse(await response.json())
    .catalogImportId;
}

export async function updateAvailability(config: Integration, vendor: Vendor, open: boolean) {
  if (!vendor.availability || !vendor.platformKey) throw new MiddlewareError(false);
  const url =
    config.origin +
    "/v2/chains/" +
    vendor.chainCode +
    "/remoteVendors/" +
    vendor.remoteId +
    "/availability";
  const response = await send(config, url, "GET");
  const stores = z
    .array(
      z.object({
        platformRestaurantId: z.string(),
        platformKey: z.string(),
        changeable: z.boolean(),
        availabilityState: z.string(),
        availabilityStates: z.array(z.string()).nullish(),
        closingReasons: z.array(z.string()).nullish(),
      }),
    )
    .parse(await response.json());
  const store = stores.find(
    (s) =>
      s.platformKey === vendor.platformKey &&
      s.platformRestaurantId === vendor.platformRestaurantId,
  );
  const target = open ? "OPEN" : "CLOSED";
  if (store?.availabilityState === target) return;
  if (
    !store?.changeable ||
    !store.availabilityStates?.includes(target) ||
    (!open && !store.closingReasons?.includes("OTHER"))
  )
    throw new MiddlewareError(false);
  await send(config, url, "PUT", {
    platformKey: vendor.platformKey,
    platformRestaurantId: vendor.platformRestaurantId,
    ...(open
      ? { availabilityState: "OPEN" }
      : { availabilityState: "CLOSED", closedReason: "OTHER" }),
  });
}
