import { afterEach, describe, expect, it, vi } from "vitest";
import { PublicationCache } from "@/features/tenancy/application/publication-cache";
import { freshCheckoutCart } from "@/features/shop/cart/services/checkout-handoff";
import { thumbnail, thumbnailSet } from "@/features/shop/menu/services/image-urls";
import { canPickUpNow, generateScheduledDaysAndSlots } from "@/features/orders/domain/order-scheduling";
import type { OfficialCart } from "@/types/types";

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("published catalog cache", () => {
  it("coalesces concurrent fills and isolates tenants, variants and revisions", async () => {
    const cache = new PublicationCache<string>();
    const first = Promise.withResolvers<string>();
    const load = vi.fn(() => first.promise);
    const a = cache.get("a", 1, "menu", load);
    const b = cache.get("a", 1, "menu", load);
    expect(a.result).toBe("miss");
    expect(b.result).toBe("coalesced");
    expect(a.value).toBe(b.value);
    expect(load).toHaveBeenCalledTimes(1);
    const newer = cache.get("a", 2, "menu", async () => "new");
    await expect(newer.value).resolves.toBe("new");
    first.resolve("old");
    await expect(b.value).resolves.toBe("old");
    expect(cache.get("a", 2, "menu", load).result).toBe("hit");
    expect(cache.get("a", 2, "api", load).result).toBe("miss");
    expect(cache.get("b", 2, "menu", load).result).toBe("miss");
    expect(cache.get("a", 1, "menu", load).result).toBe("miss");
    await expect(cache.get("a", 2, "menu", load).value).resolves.toBe("new");
  });

  it("evicts rejected, expired, oversized and least recently used publications", async () => {
    vi.useFakeTimers();
    const cache = new PublicationCache<string>(2, 10);
    const read = (id: string) => cache.get(id, 1, "api", async () => id);
    await expect(cache.get("a", 1, "api", async () => { throw new Error("db"); }).value).rejects.toThrow("db");
    const retry = read("a");
    expect(retry.result).toBe("miss");
    await retry.value;
    await read("b").value;
    expect(read("a").result).toBe("hit");
    await read("c").value;
    expect(read("a").result).toBe("hit");
    expect(read("b").result).toBe("miss");
    vi.advanceTimersByTime(45_000);
    expect(read("a").result).toBe("miss");
    await read("oversized").value;
    expect(read("oversized").result).toBe("miss");
  });
});

it("only hands a fresh server cart to a matching shop and cart", () => {
  const cart = { id: "one", expiresAt: new Date(25_000).toISOString() } as OfficialCart;
  const entry = { slug: "cafe", cart, receivedAt: 5_000 };
  expect(freshCheckoutCart(entry, "cafe", "one", 19_999)).toBe(cart);
  expect(freshCheckoutCart(entry, "cafe", "one", 20_000)).toBeNull();
  expect(freshCheckoutCart(entry, "cafe", "two", 6_000)).toBeNull();
  expect(freshCheckoutCart(entry, "bar", "one", 6_000)).toBeNull();
  expect(freshCheckoutCart(null, "cafe", "one", 6_000)).toBeNull();
  expect(freshCheckoutCart({ ...entry, receivedAt: 24_000 }, "cafe", "one", 25_000)).toBeNull();
});

it("resizes only versioned published photos and preserves older snapshots", () => {
  const base = "https://kda.ar/api/media/published/aaa/bbb/v1-" + "a".repeat(64);
  const image = base + "/1280.webp";
  expect(thumbnail(image)).toBe(base + "/192.webp");
  expect(thumbnailSet(image)).toBe(base + "/192.webp 192w, " + base + "/320.webp 320w");
  expect(thumbnail("/art/1280.webp")).toBe("/art/1280.webp");
  expect(thumbnailSet("https://other.invalid/a.jpg")).toBeUndefined();
});

it("uses one timezone formatter for the week and distinguishes scheduled and immediate pickup", () => {
  const now = new Date("2026-12-21T12:00:00Z");
  const timezone = "America/Argentina/Buenos_Aires";
  const openingHours = { monday: [{ open: "12:00", close: "13:00" }] };
  const formats = vi.spyOn(Intl.DateTimeFormat.prototype, "formatToParts");
  const slots = generateScheduledDaysAndSlots({ now, timezone, openingHours });
  expect(new Set(formats.mock.contexts).size).toBe(1);
  expect(slots[0].slots[0].label).toBe("12:00");
  expect(canPickUpNow(openingHours, timezone, now)).toBe(false);
  expect(canPickUpNow(openingHours, "UTC", now)).toBe(true);
  expect(canPickUpNow({}, timezone, now)).toBe(true);
});
