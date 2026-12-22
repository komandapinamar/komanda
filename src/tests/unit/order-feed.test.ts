import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectOrderFeed } from "@/features/orders/web/order-feed";
import { mergeOrder, reconcileSnapshot } from "@/features/orders/web/dashboard-order";
import type { AdminDashboardOrder } from "@/types/types";

class Stream extends EventTarget {
  static connections: Stream[] = [];
  constructor(readonly url: string) {
    super();
    Stream.connections.push(this);
  }
  close = vi.fn();
  order(sequence: number, orderId: string) {
    this.dispatchEvent(new MessageEvent("order", {
      data: JSON.stringify({ sequence: String(sequence), orderId }),
    }));
  }
}

const detail = vi.fn();
const snapshot = vi.fn();
const request = vi.fn();
function start() {
  return connectOrderFeed({
    eventsUrl: "/orders/events", ordersUrl: "/orders",
    initialCursor: "90", connection: vi.fn(), detail, snapshot,
  });
}
const order = (id: string, version = 2) => ({ id, version, lines: [], purchaseNumber: 23 });

beforeEach(() => {
  vi.useFakeTimers();
  Stream.connections = [];
  vi.stubGlobal("EventSource", Stream);
  vi.stubGlobal("fetch", request);
  request.mockImplementation(async (url: string) => Response.json(order(url.split("/").pop()!)));
});
afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe("Business order feed", () => {
  it("starts after the snapshot and coalesces 28 events for 9 orders", async () => {
    const feed = start();
    const [stream] = Stream.connections;
    expect(stream.url).toBe("/orders/events?cursor=90");
    stream.order(90, "old");
    for (let i = 0; i < 28; i++) stream.order(91 + i, String(i % 9));
    await vi.advanceTimersByTimeAsync(60);
    expect(request).toHaveBeenCalledTimes(9);
    expect(new Set(request.mock.calls.map(([url]) => url)).size).toBe(9);
    expect(detail).toHaveBeenCalledTimes(9);
    feed.close();
  });

  it("does not overlap requests for the same order or lose events arriving in flight", async () => {
    const feed = start();
    const [stream] = Stream.connections;
    const pending = Promise.withResolvers<Response>();
    request.mockReturnValueOnce(pending.promise);
    stream.order(91, "a");
    await vi.advanceTimersByTimeAsync(55);
    stream.order(92, "a");
    stream.order(93, "a");
    stream.order(94, "b");
    await vi.advanceTimersByTimeAsync(100);
    expect(request.mock.calls.map(([url]) => url)).toEqual(["/orders/a", "/orders/b"]);
    pending.resolve(Response.json(order("a", 1)));
    await vi.advanceTimersByTimeAsync(100);
    expect(request.mock.calls.map(([url]) => url)).toEqual(["/orders/a", "/orders/b", "/orders/a"]);
    expect(detail).toHaveBeenLastCalledWith(expect.objectContaining({ id: "a", version: 2 }));
    feed.close();
  });

  it.each(["gap", "reset", "failure"])("takes a fresh snapshot on %s and resumes at its cursor", async (reason) => {
    const feed = start();
    const [stream] = Stream.connections;
    if (reason === "failure") request.mockResolvedValueOnce(new Response("", { status: 503 }));
    request.mockResolvedValueOnce(Response.json({ data: [order("a")], eventCursor: "104" }));
    if (reason === "reset") stream.dispatchEvent(new Event("reset"));
    else stream.order(reason === "gap" ? 95 : 91, "a");
    await vi.advanceTimersByTimeAsync(60);
    expect(stream.close).toHaveBeenCalledOnce();
    expect(snapshot).toHaveBeenCalledOnce();
    const next = Stream.connections[1];
    expect(next.url).toBe("/orders/events?cursor=104");
    next.order(105, "new");
    await vi.advanceTimersByTimeAsync(60);
    expect(detail).toHaveBeenCalledWith(expect.objectContaining({ id: "new" }));
    feed.close();
  });

  it("ignores a late RSC refresh and cancels obsolete detail reads on a newer snapshot", async () => {
    const feed = start();
    const [stream] = Stream.connections;
    const pending = Promise.withResolvers<Response>();
    request.mockReturnValueOnce(pending.promise);
    stream.order(91, "a");
    await vi.advanceTimersByTimeAsync(60);
    feed.acceptSnapshot([], "90");
    feed.acceptSnapshot([], "91");
    expect(snapshot).not.toHaveBeenCalled();
    expect(stream.close).not.toHaveBeenCalled();
    feed.acceptSnapshot([], "93");
    expect(snapshot).toHaveBeenCalledOnce();
    expect(Stream.connections[1].url).toBe("/orders/events?cursor=93");
    pending.resolve(Response.json(order("a")));
    await vi.advanceTimersByTimeAsync(100);
    expect(detail).not.toHaveBeenCalled();
    feed.close();
  });

  it("never lets a stale detail or snapshot replace a newer order", () => {
    const current = [order("a", 4) as unknown as AdminDashboardOrder];
    const older = { ...current[0], version: 3 };
    expect(mergeOrder(current, older)).toBe(current);
    expect(mergeOrder(current, { ...older, version: 4 })).toBe(current);
    expect(reconcileSnapshot(current, [older])).toEqual(current);
    expect(mergeOrder(current, { ...older, version: 5 })[0].version).toBe(5);
  });
});
