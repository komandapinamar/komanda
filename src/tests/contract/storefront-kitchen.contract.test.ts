import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/v1/storefronts/[tenantSlug]/kitchen/events/route";
import { readKitchenPace } from "@/features/orders/application/kitchen-pace.service";
import type { KitchenSnapshot } from "@/features/orders/domain/kitchen-pace";
import {
  PublicTenantNotFoundError,
  PublicTenantService,
  type PublicTenant,
} from "@/features/tenancy/application/public-tenant.service";

vi.mock("@/features/orders/application/kitchen-pace.service", () => ({ readKitchenPace: vi.fn() }));

const tenant: PublicTenant = {
  id: "a", locationId: "primary", slug: "local", name: "Test", currency: "ARS", preset: "gastronomy",
};

function connect(signal?: AbortSignal, tenantSlug = tenant.slug) {
  return GET(new Request("https://example.test/kitchen/events", { signal }), {
    params: Promise.resolve({ tenantSlug }),
  });
}

describe("public kitchen events", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("does not open streams for invalid, unknown or retail storefronts", async () => {
    const resolve = vi.spyOn(PublicTenantService.prototype, "resolve")
      .mockRejectedValueOnce(new PublicTenantNotFoundError())
      .mockResolvedValueOnce({ ...tenant, preset: "express_retail" });

    expect((await connect(undefined, "...")).status).toBe(404);
    expect(resolve).not.toHaveBeenCalled();
    expect((await connect()).status).toBe(404);
    expect((await connect()).status).toBe(404);
    expect(readKitchenPace).not.toHaveBeenCalled();
  });

  it("shares refreshes for a storefront, clears on errors, and stops when the last reader leaves", async () => {
    vi.useFakeTimers();
    vi.spyOn(PublicTenantService.prototype, "resolve").mockResolvedValue(tenant);
    const read = vi.mocked(readKitchenPace)
      .mockResolvedValueOnce({ items: { soup: "fast" } })
      .mockRejectedValueOnce(new Error("private error"))
      .mockResolvedValue({ items: { pizza: "delayed" } });
    const abort = new AbortController();
    const first = await connect(abort.signal);
    const a = first.body!.getReader();
    const b = (await connect()).body!.getReader();
    const message = async (reader: typeof a) => new TextDecoder().decode((await reader.read()).value);

    try {
      expect(first.headers.get("content-type")).toContain("text/event-stream");
      expect(first.headers.get("cache-control")).toContain("no-store");
      const fast = 'event: kitchen\ndata: {"items":{"soup":"fast"}}\n\n';
      expect(await message(a)).toBe(fast);
      expect(await message(b)).toBe(fast);
      expect(read).toHaveBeenCalledTimes(1);
      abort.abort();
      expect((await a.read()).done).toBe(true);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(await message(b)).toBe('event: kitchen\ndata: {"items":{}}\n\n');
      await vi.advanceTimersByTimeAsync(10_000);
      expect(await message(b)).toBe('event: kitchen\ndata: {"items":{"pizza":"delayed"}}\n\n');
    } finally {
      await a.cancel();
      await b.cancel();
    }
    await vi.advanceTimersByTimeAsync(30_000);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("never shares a feed across tenants and drops late results after disconnect", async () => {
    vi.useFakeTimers();
    vi.spyOn(PublicTenantService.prototype, "resolve")
      .mockResolvedValueOnce(tenant)
      .mockResolvedValueOnce({ ...tenant, id: "b", slug: "otro" });
    const pending = Promise.withResolvers<KitchenSnapshot>();
    const read = vi.mocked(readKitchenPace)
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce({ items: { tea: "fast" } });
    const a = await connect();
    const b = await connect(undefined, "otro");
    await vi.advanceTimersByTimeAsync(25_000);
    expect(read.mock.calls.filter(([store]) => store.id === "a")).toHaveLength(1);
    expect(read.mock.calls.some(([store]) => store.id === "b")).toBe(true);
    await a.body!.cancel();
    await b.body!.cancel();
    pending.resolve({ items: {} });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(vi.getTimerCount()).toBe(0);
  });
});
