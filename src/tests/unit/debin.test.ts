import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { debinCommand } from "@/features/payments/application/debin.service";
import { DebinInvalidAccount, DebinUnavailable } from "@/features/payments/domain/debin";
import { BindDebinClient, bindSeller, DebinRejected, verifyDebin } from "@/features/payments/infrastructure/debin.client";

const seller = {
  username: "test", password: randomUUID(), bankId: "322", accountId: "seller", viewId: "owner",
  sellerCbu: "1".repeat(22), sellerCuit: "2".repeat(11), merchant: "Local",
};
const api = "https://sandbox.bind.com.ar/v1";
const config = { ...seller, api };
const expected = { id: "abc", originId: "reference", buyerCbu: "3".repeat(22), amount: "135.25" };
const details = {
  origin_id: expected.originId, sellerAccountCBU: seller.sellerCbu, sellerCuit: seller.sellerCuit,
  buyerAccountCBU: expected.buyerCbu, preauthorized: false,
};
const payment = {
  id: expected.id, type: "DEBIN", from: { bank_id: "322", account_id: seller.accountId },
  details, charge: { value: { currency: "ARS", amount: 135.25 } }, status: "COMPLETED",
};
function simulatedBank(...responses: Response[]) {
  const replies = [Response.json({ token: "test" }), ...responses];
  const request = vi.fn(async () => replies.shift()!);
  vi.stubGlobal("fetch", request);
  return new BindDebinClient(config);
}

describe("DEBIN Spot", () => {
  it("binds credentials to the configured tenant and a BIND HTTPS URL", () => {
    vi.stubEnv("BIND_DEBIN_ACCOUNTS", JSON.stringify({ local: seller }));
    vi.stubEnv("BIND_DEBIN_API_URL", api);
    expect(bindSeller("local")).toEqual(config);
    expect(bindSeller("other")).toBeNull();
    for (const url of ["http://sandbox.bind.com.ar", api.replace(".ar", ".ar.example.org"), "https://localhost"]) {
      vi.stubEnv("BIND_DEBIN_API_URL", url);
      expect(bindSeller("local")).toBeNull();
    }
  });

  it("prevents customer-supplied amounts, seller information and payment results", () => {
    const confirm = { action: "confirm", confirmationId: randomUUID() };
    expect(debinCommand.parse(confirm)).toEqual(confirm);
    for (const field of ["amount", "seller", "status", "account", "provision", "cbu"]) {
      expect(debinCommand.safeParse({ ...confirm, [field]: "1" }).success).toBe(false);
    }
    expect(debinCommand.safeParse({ action: "identify", alias: "../local", document: "12345678" }).success).toBe(false);
  });

  it("requires an exact spot debit from the selected account", () => {
    expect(verifyDebin(payment, config, expected)).toBe("completed");
    for (const difference of [
      { type: "TRANSFER" }, { id: "different" }, { status_description: "IN_PROGRESS" },
      { from: { bank_id: "322", account_id: "other" } },
      { charge: { value: { currency: "USD", amount: 135.25 } } },
      { charge: { value: { currency: "ARS", amount: 135.26 } } },
      { charge: { value: { currency: "ARS", amount: "135.251" } } },
      ...[{ sellerCuit: "4".repeat(11) }, { sellerAccountCBU: "5".repeat(22) },
        { origin_id: "unrelated" }, { buyerAccountCBU: "7".repeat(22) }, { preauthorized: true }]
        .map(change => ({ details: { ...details, ...change } })),
    ]) expect(verifyDebin({ ...payment, ...difference }, config, expected)).toBe("review");
  });

  it.each([
    ["PENDING", "AWAITING_CONFIRMATION", "pending"], ["IN_PROGRESS", null, "pending"],
    ["REJECTED_CLIENT", null, "failed"], ["FAILED", "NO_BALANCE", "failed"],
    ["EXPIRED", null, "expired"], ["CANCELED", null, "failed"],
    ["CREDIT_ERROR", null, "review"], ["UNKNOWN", null, "review"],
    ["PENDING", "COMPLETED", "review"], ["COMPLETED", "EXPIRED", "review"],
  ])("checks the bank state %s with %s", (status, detail, expectedState) => {
    expect(verifyDebin({ ...payment, status, status_description: detail }, config, expected)).toBe(expectedState);
  });

  it("does not treat a cancel request as a successful cancellation", async () => {
    const bank = simulatedBank(Response.json({ ...payment, status: "PENDING", status_description: "AWAITING_CONFIRMATION" }),
      new Response(null, { status: 204 }), Response.json(payment));
    expect(await bank.check(expected, true)).toBe("completed");
    expect(fetch).toHaveBeenNthCalledWith(3, expect.stringContaining("/DEBIN/abc"), expect.objectContaining({ method: "DELETE" }));
  });

  it("distinguishes unsupported accounts from unknown outcomes", async () => {
    const reject = simulatedBank(Response.json({ code: "TX022" }, { status: 409 }));
    await expect(reject.create(expected.originId, expected.buyerCbu, expected.amount)).rejects.toThrow(DebinRejected);
    const timeout = simulatedBank(new Response(null, { status: 504 }));
    await expect(timeout.create(expected.originId, expected.buyerCbu, expected.amount)).rejects.toThrow(DebinUnavailable);
    const invalid = simulatedBank(new Response(null, { status: 409 }));
    await expect(invalid.identify("cuenta.ana", "12345678")).rejects.toThrow(DebinInvalidAccount);
  });
});
