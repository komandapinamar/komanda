import type { PublicTenant } from "@/features/tenancy/application/public-tenant.service";
import { shutdownManager } from "@/lib/runtime/shutdown";
import { readKitchenPace } from "../application/kitchen-pace.service";

const INTERVAL_MS = 10_000;
const encoder = new TextEncoder();
type Listener = (message: Uint8Array) => void;
type Feed = {
  listeners: Set<Listener>;
  latest?: Uint8Array;
  timer?: ReturnType<typeof setTimeout>;
};

// One sequential read per active storefront per process, regardless of how
// many people are looking at Reels. The last disconnect releases the feed.
const feeds = new Map<string, Feed>();

function subscribe(tenant: PublicTenant, correlationId: string, send: Listener) {
  const key = `${tenant.id}:${tenant.locationId}:${tenant.slug}`;
  const feed: Feed = feeds.get(key) ?? { listeners: new Set() };

  async function refresh() {
    const snapshot = await readKitchenPace(tenant, correlationId).catch(() => ({ items: {} }));
    if (!feed.listeners.size) return;
    feed.latest = encoder.encode(`event: kitchen\ndata: ${JSON.stringify(snapshot)}\n\n`);
    for (const listener of feed.listeners) listener(feed.latest);
    feed.timer = setTimeout(refresh, INTERVAL_MS);
  }

  feed.listeners.add(send);
  if (!feeds.has(key)) {
    feeds.set(key, feed);
    void refresh();
  } else if (feed.latest) {
    send(feed.latest);
  }

  return () => {
    feed.listeners.delete(send);
    if (!feed.listeners.size) {
      clearTimeout(feed.timer);
      feeds.delete(key);
    }
  };
}

export function kitchenStream(tenant: PublicTenant, correlationId: string, signal: AbortSignal) {
  let cleanup: () => void;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      if (signal.aborted || shutdownManager.isTerminating()) {
        controller.close();
        return;
      }

      const close = () => {
        cleanup();
        controller.close();
      };
      const unsubscribe = subscribe(tenant, correlationId, message => {
        if (controller.desiredSize && controller.desiredSize > 0) controller.enqueue(message);
      });
      const unregister = shutdownManager.registerSseClient(close);
      cleanup = () => {
        signal.removeEventListener("abort", close);
        unregister();
        unsubscribe();
      };
      signal.addEventListener("abort", close, { once: true });
    },
    cancel() {
      cleanup?.();
    },
  });
}
