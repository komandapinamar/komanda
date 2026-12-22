import { describe, expect, it } from "vitest";
import {
  isOpenAt,
  formatScheduledForDisplay,
  generateScheduledDaysAndSlots,
  OrderSchedulingError,
  validateScheduledPickupTime,
} from "@/features/orders/domain/order-scheduling";
import { buildCheckoutPayload } from "@/features/shop/checkout/components/checkout-payload";

describe("Programar Pedidos (Scheduled Pickup Orders)", () => {
  const fixedNow = new Date("2026-10-29T15:00:00.000Z"); // 12:00 Argentina (UTC-3)

  it("returns null when scheduledFor is null, undefined, or blank (ASAP mode)", () => {
    expect(validateScheduledPickupTime(null, { now: fixedNow })).toBeNull();
    expect(validateScheduledPickupTime(undefined, { now: fixedNow })).toBeNull();
    expect(validateScheduledPickupTime("   ", { now: fixedNow })).toBeNull();
  });

  it("rejects ASAP orders while the store is closed", () => {
    const openingHours = { thursday: [{ open: "01:00", close: "08:00" }] };
    expect(() =>
      validateScheduledPickupTime(null, { now: fixedNow, openingHours }),
    ).toThrow(OrderSchedulingError);
    expect(
      validateScheduledPickupTime(null, {
        now: new Date("2026-10-29T06:00:00.000Z"), // Thu 03:00
        openingHours,
      }),
    ).toBeNull();
  });

  it("accepts ASAP orders in a range that crosses midnight", () => {
    const openingHours = { wednesday: [{ open: "20:00", close: "02:00" }] };
    expect(
      validateScheduledPickupTime(null, {
        now: new Date("2026-10-29T04:00:00.000Z"), // Thu 01:00
        openingHours,
      }),
    ).toBeNull();
  });

  it("accepts a valid future scheduled timestamp between 15m and 7d ahead", () => {
    const validTarget = "2026-10-29T18:30:00.000Z";
    const result = validateScheduledPickupTime(validTarget, { now: fixedNow });
    expect(result).toBeInstanceOf(Date);
    expect(result?.toISOString()).toBe(validTarget);
  });

  it("rejects scheduled timestamps in the past or less than 10m in the future", () => {
    expect(() =>
      validateScheduledPickupTime("2026-10-29T15:05:00.000Z", {
        now: fixedNow,
      }),
    ).toThrow(OrderSchedulingError);

    expect(() =>
      validateScheduledPickupTime("2026-10-29T14:00:00.000Z", {
        now: fixedNow,
      }),
    ).toThrow(OrderSchedulingError);
  });

  it("rejects scheduled timestamps more than 7 days in the future", () => {
    expect(() =>
      validateScheduledPickupTime("2026-11-10T15:00:00.000Z", {
        now: fixedNow,
      }),
    ).toThrow(OrderSchedulingError);
  });

  it("uses the same local overnight shift for immediate pickup, slot generation and confirmation", () => {
    const openingHours = { sunday: [{ open: "21:00", close: "02:00" }] };
    const timezone = "America/Argentina/Buenos_Aires";
    const now = new Date("2026-12-21T02:30:00Z");
    const pickup = new Date("2026-12-21T04:00:00Z");
    expect(isOpenAt(now, openingHours, timezone)).toBe(true);
    expect(isOpenAt(pickup, openingHours, timezone)).toBe(true);
    expect(isOpenAt(new Date("2026-12-21T05:01:00Z"), openingHours, timezone)).toBe(false);
    const slots = generateScheduledDaysAndSlots({ now, openingHours, timezone });
    expect(slots.flatMap((group) => group.slots.map((slot) => slot.iso))).toContain(pickup.toISOString());
    expect(validateScheduledPickupTime(pickup, { now, openingHours, timezone })).toEqual(pickup);
  });

  it("enforces store openingHours when provided", () => {
    const openingHours = {
      thursday: [{ open: "12:00", close: "16:00" }],
    };

    // 13:30 ART (16:30 UTC) on Thursday -> inside 12:00..16:00
    const inside = validateScheduledPickupTime("2026-10-29T16:30:00.000Z", {
      now: fixedNow,
      openingHours,
      timezone: "America/Argentina/Buenos_Aires",
    });
    expect(inside?.toISOString()).toBe("2026-10-29T16:30:00.000Z");

    // 20:00 ART (23:00 UTC) on Thursday -> outside 12:00..16:00
    expect(() =>
      validateScheduledPickupTime("2026-10-29T23:00:00.000Z", {
        now: fixedNow,
        openingHours,
        timezone: "America/Argentina/Buenos_Aires",
      }),
    ).toThrow(OrderSchedulingError);

    // Closed weekday (Friday has no ranges configured)
    expect(() =>
      validateScheduledPickupTime("2026-10-30T16:30:00.000Z", {
        now: fixedNow,
        openingHours,
        timezone: "America/Argentina/Buenos_Aires",
      }),
    ).toThrow(OrderSchedulingError);

    // Empty openingHours object (store has no ranges configured at all)
    expect(() =>
      validateScheduledPickupTime("2026-10-29T16:30:00.000Z", {
        now: fixedNow,
        openingHours: {},
        timezone: "America/Argentina/Buenos_Aires",
      }),
    ).toThrow(OrderSchedulingError);
  });

  it("filters generated pickup slots strictly to store openingHours", () => {
    const openingHours = {
      thursday: [{ open: "13:00", close: "14:00" }],
    };
    const groups = generateScheduledDaysAndSlots({
      now: fixedNow,
      openingHours,
      timezone: "America/Argentina/Buenos_Aires",
    });

    expect(groups).toHaveLength(1);
    expect(groups[0]?.label).toBe("Hoy");
    expect(groups[0]?.slots.map((s) => s.label)).toEqual([
      "13:00",
      "13:15",
      "13:30",
      "13:45",
      "14:00",
    ]);

    expect(
      generateScheduledDaysAndSlots({
        now: fixedNow,
        openingHours: {},
        timezone: "America/Argentina/Buenos_Aires",
      }),
    ).toEqual([]);
  });

  it("generates grouped 15-minute pickup slots for Hoy and Mañana", () => {
    const groups = generateScheduledDaysAndSlots({
      now: fixedNow,
      timezone: "America/Argentina/Buenos_Aires",
    });

    expect(groups.length).toBeGreaterThanOrEqual(2);
    expect(groups[0]?.label).toBe("Hoy");
    expect(groups[0]?.slots.length).toBeGreaterThan(0);
    expect(groups[1]?.label).toBe("Mañana");
  });

  it("formats scheduled timestamps in readable Spanish", () => {
    const formattedToday = formatScheduledForDisplay(
      "2026-10-29T18:30:00.000Z",
      {
        now: fixedNow,
        timezone: "America/Argentina/Buenos_Aires",
      },
    );
    expect(formattedToday).toBe("Hoy 15:30");

    const formattedTomorrow = formatScheduledForDisplay(
      "2026-10-30T16:15:00.000Z",
      {
        now: fixedNow,
        timezone: "America/Argentina/Buenos_Aires",
      },
    );
    expect(formattedTomorrow).toBe("Mañana 13:15");
  });

  it("includes scheduledFor in buildCheckoutPayload when provided", () => {
    const payload = buildCheckoutPayload({
      cartId: "cart-123",
      cartVersion: 1,
      customer: { name: "Martín", phone: "1123456789" },
      notes: "Sin sal",
      scheduledFor: "2026-10-29T18:30:00.000Z",
    });

    expect(payload.scheduledFor).toBe("2026-10-29T18:30:00.000Z");
  });
});
