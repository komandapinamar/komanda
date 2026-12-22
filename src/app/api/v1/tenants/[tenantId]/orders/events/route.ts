import { administrativeTenantContext } from "@/features/identity/web/tenant-authority";
import { OrderQueryService } from "@/features/orders/application/order-query.service";
import {
  formatResetEvent,
  resolveEventCursor,
} from "@/features/orders/domain/order-event-cursor";
import { orderErrorResponse } from "@/features/orders/web/order-http";
import { correlationIdFromRequest } from "@/lib/observability/request-context";
import { shutdownManager } from "@/lib/runtime/shutdown";

type RouteContext = { params: Promise<{ tenantId: string }> };

const encoder = new TextEncoder();
const POLL_INTERVAL_MS = 2000;
const HEARTBEAT_INTERVAL_MS = 15000;

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function eventMessage(input: { id: string; data: unknown }) {
  return `id: ${input.id}\nevent: order\ndata: ${JSON.stringify(input.data)}\n\n`;
}

function heartbeatMessage() {
  return `: heartbeat ${Date.now()}\n\n`;
}

export async function GET(request: Request, route: RouteContext) {
  const correlationId = correlationIdFromRequest(request);
  try {
    const { tenantId } = await route.params;
    const context = await administrativeTenantContext(
      request,
      tenantId,
      correlationId,
    );
    let lastEventId =
      request.headers.get("last-event-id") ??
      new URL(request.url).searchParams.get("cursor") ??
      null;
    let closed = false;
    let pollTimer: ReturnType<typeof setTimeout> | null = null;
    let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
    let closeStream: () => void;
    const service = new OrderQueryService();

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        let unregisterShutdown: (() => void) | null = null;
        closeStream = () => {
          if (closed) return;
          closed = true;
          if (unregisterShutdown) unregisterShutdown();
          if (pollTimer) clearTimeout(pollTimer);
          request.signal.removeEventListener("abort", closeStream);
          if (heartbeatTimer) clearInterval(heartbeatTimer);
          try {
            controller.close();
          } catch {}
        };
        unregisterShutdown = shutdownManager.registerSseClient(closeStream);
        request.signal.addEventListener("abort", closeStream, { once: true });
        if (request.signal.aborted) return closeStream();

        const enqueue = (message: string) => {
          if (!closed) controller.enqueue(encoder.encode(message));
        };

        const sendEvents = async (initialHead?: bigint) => {
          try {
            const events = await service.eventsAfter({ context, lastEventId });
            if (closed) return;
            if (!events.length && initialHead !== undefined && BigInt(lastEventId || "0") < initialHead) {
              // Retention can remove every event between the cursor and the head.
              lastEventId = initialHead.toString();
              enqueue(formatResetEvent({ reason: "gap", head: initialHead }));
            }
            for (const event of events) {
              lastEventId = event.sequence;
              enqueue(eventMessage({ id: event.sequence, data: event }));
            }
            // Finish this poll before scheduling the next. Slow queries must
            // never race each other using the same cursor.
            if (!closed) pollTimer = setTimeout(() => void sendEvents(), POLL_INTERVAL_MS);
          } catch (error) {
            console.error("[orders:sse] Failed to read order events.", error);
            closeStream();
          }
        };

        // A malformed or ahead-of-log cursor opens a valid stream but can never
        // deliver events. Signal the client to resync and continue from head.
        let head: bigint;
        try {
          head = await service.eventsHead({ context });
          if (closed) return;
          const resolution = resolveEventCursor({ raw: lastEventId, head });
          if (resolution.kind === "reset") {
            lastEventId = resolution.head.toString();
            enqueue(
              formatResetEvent({
                reason: resolution.reason,
                head: resolution.head,
              }),
            );
          }
        } catch (error) {
          console.error("[orders:sse] Failed to resolve event cursor.", error);
          closeStream();
          return;
        }

        enqueue(`retry: ${POLL_INTERVAL_MS}\n\n`);
        await sendEvents(head);
        if (closed) return;
        heartbeatTimer = setInterval(() => {
          enqueue(heartbeatMessage());
        }, HEARTBEAT_INTERVAL_MS);
      },
      cancel() {
        closeStream();
      },
    });

    return new Response(stream, {
      headers: {
        "Cache-Control": "private, no-store, no-transform",
        Connection: "keep-alive",
        "Content-Type": "text/event-stream; charset=utf-8",
        "X-Accel-Buffering": "no",
        "X-Correlation-Id": correlationId,
      },
    });
  } catch (error) {
    return orderErrorResponse(error, correlationId);
  }
}
