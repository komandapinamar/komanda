import type { AdminDashboardOrder } from "@/types/types";
import type { OrderView } from "../infrastructure/order.repository";
import { toDashboardOrder } from "./dashboard-order";

export type ConnectionState = "connecting" | "live" | "reconnecting";

type FeedOptions = {
  eventsUrl: string;
  ordersUrl: string;
  initialCursor: string;
  connection: (state: ConnectionState) => void;
  detail: (order: AdminDashboardOrder) => void;
  snapshot: (orders: AdminDashboardOrder[]) => void;
};

async function read<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal, cache: "no-store" });
  if (!response.ok) throw new Error("Order refresh failed");
  return response.json();
}

export function connectOrderFeed(options: FeedOptions) {
  const pending = new Set<string>();
  const active = new Set<string>();
  let cursor = BigInt(options.initialCursor);
  let source: EventSource | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let controller = new AbortController();
  let closed = false;
  let failures = 0;

  function stop() {
    source?.close();
    source = undefined;
    controller.abort();
    clearTimeout(timer);
    clearTimeout(retry);
    timer = undefined;
    pending.clear();
    active.clear();
  }

  // A failed detail read is also a gap. The browser may already have acknowledged
  // the SSE id, so reconnecting alone would silently skip the update.
  async function resync() {
    if (closed) return;
    stop();
    options.connection("reconnecting");
    controller = new AbortController();
    const { signal } = controller;
    try {
      const page = await read<{ data: OrderView[]; eventCursor: string }>(
        options.ordersUrl + "?snapshot=1", signal,
      );
      if (signal.aborted) return;
      cursor = BigInt(page.eventCursor);
      options.snapshot(page.data.map(toDashboardOrder));
      failures = 0;
      subscribe();
    } catch {
      if (!signal.aborted) retry = setTimeout(resync, Math.min(30_000, 1000 * 2 ** failures++));
    }
  }

  async function load(id: string) {
    const { signal } = controller;
    active.add(id);
    try {
      const order = await read<OrderView>(options.ordersUrl + "/" + encodeURIComponent(id), signal);
      if (!signal.aborted) options.detail(toDashboardOrder(order));
    } catch {
      if (!signal.aborted) void resync();
    } finally {
      if (!signal.aborted) {
        active.delete(id);
        // A second event that arrived during the read can be newer than its snapshot.
        if (pending.has(id)) refresh(id);
      }
    }
  }

  function flush() {
    timer = undefined;
    for (const id of pending) {
      if (active.has(id)) continue;
      pending.delete(id);
      void load(id);
    }
  }

  function refresh(id: string) {
    if (closed || !source) return;
    pending.add(id);
    if (!timer && !active.has(id)) timer = setTimeout(flush, 50);
  }

  function subscribe() {
    // Native reconnect sends Last-Event-ID, which the server prefers to ?cursor.
    const stream = new EventSource(options.eventsUrl + "?cursor=" + cursor);
    source = stream;
    stream.onopen = () => {
      if (source === stream) options.connection("live");
    };
    stream.onerror = () => {
      if (source !== stream) return;
      options.connection("reconnecting");
      if (stream.readyState === EventSource.CLOSED) retry = setTimeout(resync, 2000);
    };
    stream.addEventListener("reset", () => {
      if (source === stream) void resync();
    });
    stream.addEventListener("order", (event: MessageEvent<string>) => {
      if (source !== stream) return;
      try {
        const { orderId, sequence } = JSON.parse(event.data);
        if (!orderId || typeof orderId !== "string" || typeof sequence !== "string" || !/^\d+$/.test(sequence)) {
          return void resync();
        }
        const next = BigInt(sequence);
        if (next <= cursor) return;
        if (next !== cursor + BigInt(1)) return void resync();
        cursor = next;
        refresh(orderId);
      } catch {
        void resync();
      }
    });
  }

  // A router refresh can finish after live updates. Only replace the list
  // and re-open the stream if that response covers a strictly newer cursor.
  function acceptSnapshot(page: AdminDashboardOrder[], eventCursor: string) {
    const next = BigInt(eventCursor);
    if (closed || next <= cursor) return;
    stop();
    cursor = next;
    controller = new AbortController();
    options.snapshot(page);
    failures = 0;
    subscribe();
  }

  subscribe();
  return { refresh, acceptSnapshot, close() { closed = true; stop(); } };
}
