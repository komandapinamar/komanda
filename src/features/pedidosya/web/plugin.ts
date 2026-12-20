import "server-only";
import { z } from "zod";
import { OrderNotFoundError } from "@/features/orders/application/order-errors";
import { createVerifiedTenantContext } from "@/lib/tenant-context/types";
import { correlationIdFromRequest } from "@/lib/observability/request-context";
import { handleStatus } from "../application/order-actions";
import { receiveOrder } from "../application/receive-order";
import { recordAvailability, recordCatalogStatus } from "../application/vendor-sync";
import { InvalidDispatch } from "../domain/dispatch";
import { integrationConfig } from "../infrastructure/config";
import { verifyPluginRequest } from "../infrastructure/middleware";

const maxBytes = 1024 * 1024;
async function readBody(request: Request) {
  if (!request.body || Number(request.headers.get("content-length")) > maxBytes)
    throw new InvalidDispatch();
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    size += chunk.value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new InvalidDispatch();
    }
    text += decoder.decode(chunk.value, { stream: true });
  }
  try {
    return JSON.parse(text + decoder.decode()) as unknown;
  } catch {
    throw new InvalidDispatch();
  }
}

type Route = { remoteId: string } & (
  | { type: "dispatch" }
  | { type: "status"; remoteOrderId: string }
  | { type: "availability" }
  | { type: "catalog"; requestId: string }
);

export async function handlePlugin(request: Request, route: Route) {
  const config = integrationConfig();
  if (!config || !(await verifyPluginRequest(request, config)))
    return new Response(null, { status: 401 });
  const vendor = config.vendors.find((v) => v.remoteId === route.remoteId);
  try {
    if (!vendor) throw new OrderNotFoundError();
    const context = createVerifiedTenantContext({
      tenantId: vendor.tenantId,
      locationId: vendor.locationId,
      source: "webhook",
      actor: { kind: "service", serviceId: "pedidosya" },
      correlationId: correlationIdFromRequest(request),
    });
    const body = await readBody(request);
    switch (route.type) {
      case "dispatch": {
        const remoteOrderId = await receiveOrder(context, config, vendor, body);
        return Response.json({ remoteResponse: { remoteOrderId } });
      }
      case "status": {
        const status = z.object({ status: z.string().min(1).max(128) }).parse(body);
        if (!z.uuid().safeParse(route.remoteOrderId).success) throw new OrderNotFoundError();
        await handleStatus(context, vendor, route.remoteOrderId, status.status);
        break;
      }
      case "catalog":
        await recordCatalogStatus(context, vendor, route.requestId, body);
        break;
      case "availability":
        await recordAvailability(context, vendor, body);
        break;
    }
    return new Response(null, { status: 200 });
  } catch (error) {
    if (error instanceof OrderNotFoundError && route.type !== "dispatch")
      return new Response(null, { status: 404 });
    if (
      error instanceof InvalidDispatch ||
      error instanceof z.ZodError ||
      error instanceof OrderNotFoundError
    ) {
      return Response.json(
        { reason: "MENU_ACCOUNT_SETTINGS", message: "Invalid request" },
        { status: 400 },
      );
    }
    // Retryable, with no provider response, credential or customer data in the error.
    return new Response(null, { status: 500 });
  }
}
