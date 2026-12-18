import { describe, expect, it } from "vitest";
import { reserveAmount, incomingTransfer, transferMatches } from "@/features/payments/domain/alias-transfer";

const payment = {
  id: 9281,
  collector_id: 353,
  transaction_amount: 199.61,
  currency_id: "ARS",
  status: "approved",
  status_detail: "accredited",
  live_mode: true,
  operation_type: "money_transfer",
  date_created: "2026-12-14T12:01:03Z",
  date_approved: "2026-12-14T12:01:04Z",
};
const window = {
  amount: "199.61",
  sellerId: "353",
  startsAt: Date.parse("2026-12-14T12:00:00Z"),
  expiresAt: Date.parse("2026-12-14T12:10:00Z"),
};

describe("transferencia al alias MP", () => {
  it("chooses a distinct non-round total, never charges more and refuses exhaustion", () => {
    const used = new Set<number>();
    for (let i = 0; i < 99; i++) {
      const amount = reserveAmount(10000, used, 55)!;
      expect(amount).toBeGreaterThanOrEqual(9901);
      expect(amount).toBeLessThan(10000);
      expect(used.has(amount)).toBe(false);
      used.add(amount);
    }
    expect(reserveAmount(10000, used, 0)).toBeNull();
    expect(reserveAmount(1, new Set(), 0)).toBe(1);
    expect(reserveAmount(10002, new Set([10002, 10001]), 0)).toBe(9999);
  });
  it("matches distinct payment IDs only, including incoming bank CVU credits", () => {
    expect(transferMatches([payment, payment], window)).toEqual(["9281"]);
    expect(transferMatches([payment, { ...payment, id: 2 }], window)).toHaveLength(2);
    expect(
      incomingTransfer(
        { ...payment, operation_type: "account_fund", payment_method_id: "cvu", payer: { id: 123 } },
        window,
      ),
    ).toBe(true);
  });
  it.each([null, { id: 353 }, { id: "353" }, { id: 0 }, { id: "" }])(
    "counts CVU credit from an unclear payer as a competing match, without authorizing it (%o)",
    (payer) => {
      const bank = { ...payment, id: 2, operation_type: "account_fund", payment_method_id: "cvu", payer };
      expect(transferMatches([bank, payment], window)).toEqual(["2", "9281"]);
      expect(incomingTransfer(bank, window)).toBe(false);
      expect(
        transferMatches(
          [
            { ...bank, collector_id: 1 },
            { ...bank, transaction_amount: 1 },
          ],
          window,
        ),
      ).toEqual([]);
    },
  );
  it.each([
    { status: "pending" },
    { transaction_amount: 199.611 },
    { transaction_amount: 199.62 },
    { collector_id: 30 },
    { currency_id: "USD" },
    { transaction_amount_refunded: 1 },
    { live_mode: false },
    { preference_id: "checkout" },
    { operation_type: "regular_payment" },
    { operation_type: "account_fund" },
    { date_approved: "2026-12-14T12:10:00Z" },
    { date_created: "2026-12-14T11:59:59Z" },
    { date_approved: null },
    { id: undefined },
    { status_detail: "partially_refunded" },
    { payer: { id: 353 } },
    { id: 1e20 },
  ])("rejects unsafe candidate %o", (change) => {
    expect(incomingTransfer({ ...payment, ...change }, window)).toBe(false);
  });
});
