import { expect, it, vi } from "vitest";
import { AliasPaymentClient, AliasProviderError } from "@/features/payments/infrastructure/alias.client";

const search = () => new AliasPaymentClient().search("token", "55", new Date(1), new Date(5000));
const page = (offset: number, total: number, ids: number[]) =>
  Response.json({
    paging: { total, offset },
    results: ids.map((id) => ({ id })),
  });

it("consumes all pages with the seller token before matching any credit", async () => {
  const offsets: string[] = [];
  vi.stubGlobal("fetch", async (url: URL, options: RequestInit) => {
    expect(url.origin).toBe("https://api.mercadopago.com");
    expect(url.searchParams.get("collector.id")).toBe("55");
    expect(options.headers).toEqual({ Authorization: "Bearer token" });
    expect(options.cache).toBe("no-store");
    const offset = url.searchParams.get("offset")!;
    offsets.push(offset);
    return offset === "0" ? page(0, 2, [1]) : page(1, 2, [2]);
  });
  expect(await search()).toEqual([{ id: 1 }, { id: 2 }]);
  expect(offsets).toEqual(["0", "1"]);
});

it.each([
  () => page(1, 2, []),
  () => page(1, 3, [2]),
  () => page(0, 2, [2]),
  () => new Response(null, { status: 429 }),
])("rejects incomplete or changing search results", async (secondPage) => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(page(0, 2, [1]))
      .mockResolvedValueOnce(secondPage()),
  );
  await expect(search()).rejects.toThrow(AliasProviderError);
});

it("checks payment details independently of the search result", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      Response.json({
        id: 987,
        collector_id: 55,
        transaction_amount: 20.11,
        currency_id: "ARS",
        operation_type: "money_transfer",
        status: "approved",
        status_detail: "accredited",
        live_mode: true,
        date_created: new Date(1).toISOString(),
        date_approved: new Date(2).toISOString(),
      }),
    ),
  );
  await expect(
    new AliasPaymentClient().confirm("token", "123", {
      sellerId: "55",
      amount: "20.11",
      startsAt: 0,
      expiresAt: 5000,
    }),
  ).rejects.toThrow(AliasProviderError);
});

const window = { sellerId: "55", amount: "20.11", startsAt: 0, expiresAt: 5000 };
const bank = {
  id: 987,
  collector_id: 55,
  transaction_amount: 20.11,
  currency_id: "ARS",
  operation_type: "account_fund",
  payment_method_id: "cvu",
  payment_type_id: "bank_transfer",
  status: "approved",
  status_detail: "accredited",
  live_mode: true,
  date_created: new Date(1).toISOString(),
  date_approved: new Date(2).toISOString(),
};
const clear = { ...bank, payer: { id: 42 } };
const unclear = { ...bank, payer: { id: 55 } };

it.each([
  [unclear, unclear],
  [unclear, clear],
  [clear, unclear],
])("holds a CVU match if the search or details lack a distinct payer", async (candidate, detail) => {
  const request = vi.fn().mockResolvedValue(Response.json(detail));
  vi.stubGlobal("fetch", request);
  await expect(new AliasPaymentClient().resolve("token", [candidate], window)).resolves.toBe(
    "unverified_origin",
  );
  expect(request).toHaveBeenCalledOnce();
});

it("never discards a competing CVU credit to approve a different match", async () => {
  const request = vi.fn();
  vi.stubGlobal("fetch", request);
  await expect(
    new AliasPaymentClient().resolve("token", [unclear, { ...clear, id: 123 }], window),
  ).resolves.toBe("ambiguous");
  expect(request).not.toHaveBeenCalled();
});

it("can confirm a bank transfer when search and detail show the distinct payer", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(clear)));
  await expect(new AliasPaymentClient().resolve("token", [clear], window)).resolves.toEqual(clear);
});
