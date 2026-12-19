import "server-only";
import { z } from "zod";
import { moneyToCents } from "@/features/cart/domain/cart.rules";
import { isProductionEnvironment } from "@/lib/config/environment";
import { DEBIN_SECONDS, DebinInvalidAccount, DebinUnavailable, type DebinAccount } from "../domain/debin";

const identifier = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
const cbu = z.string().regex(/^\d{22}$/);
const sellerSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
  bankId: identifier,
  accountId: identifier,
  viewId: identifier,
  sellerCbu: cbu,
  sellerCuit: z.string().regex(/^\d{11}$/),
  merchant: z.string().trim().min(2).max(100),
}).strict();

export function bindSeller(tenantId: string) {
  try {
    const url = new URL(process.env.BIND_DEBIN_API_URL ?? "");
    if (url.protocol !== "https:" || !url.hostname.endsWith(".bind.com.ar") ||
        url.username || url.password || url.search || url.hash || url.port ||
        (isProductionEnvironment() && url.hostname.includes("sandbox"))) return null;
    const configured = JSON.parse(process.env.BIND_DEBIN_ACCOUNTS ?? "{}");
    const seller = sellerSchema.parse(configured[tenantId]);
    return { ...seller, api: url.href.replace(/\/+$/, "") };
  } catch {
    return null;
  }
}

export type BindSeller = NonNullable<ReturnType<typeof bindSeller>>;

const accountSchema = z.object({
  owners: z.array(z.object({ id: z.coerce.string(), display_name: z.string().min(1) })),
  type: z.string().min(1),
  is_active: z.literal(true),
  currency: z.literal("ARS"),
  account_routing: z.object({ address: cbu }),
  bank_routing: z.object({ address: z.string().min(1) }),
});

const paymentSchema = z.object({
  id: identifier,
  type: z.literal("DEBIN"),
  from: z.object({ bank_id: z.string(), account_id: z.string() }),
  details: z.object({
    origin_id: z.string(),
    sellerAccountCBU: cbu,
    sellerCuit: z.coerce.string(),
    buyerAccountCBU: cbu.optional(),
    buyerAcountCBU: cbu.optional(),
    preauthorized: z.boolean().optional(),
  }),
  charge: z.object({ value: z.object({
    currency: z.literal("ARS"),
    amount: z.coerce.string().regex(/^\d{1,10}(?:\.\d{1,2})?$/),
  }) }),
  status: z.string(),
  status_description: z.string().nullish(),
});

export class DebinRejected extends Error {}

export type DebinResult = "completed" | "pending" | "failed" | "expired" | "review";

export function verifyDebin(raw: unknown, seller: BindSeller, expected: {
  id: string; originId: string; amount: string; buyerCbu: string;
}): DebinResult {
  const parsed = paymentSchema.safeParse(raw);
  if (!parsed.success) return "review";
  const { id, from, details, charge, status, status_description: detail } = parsed.data;
  if (id !== expected.id || details.origin_id !== expected.originId || details.preauthorized === true ||
      from.bank_id !== seller.bankId || from.account_id !== seller.accountId ||
      details.sellerAccountCBU !== seller.sellerCbu || details.sellerCuit !== seller.sellerCuit ||
      (details.buyerAccountCBU ?? details.buyerAcountCBU) !== expected.buyerCbu ||
      (details.buyerAcountCBU && details.buyerAcountCBU !== expected.buyerCbu) ||
      moneyToCents(charge.value.amount) !== moneyToCents(expected.amount)) return "review";
  if (status === "COMPLETED") return !detail || detail === "COMPLETED" ? "completed" : "review";
  if (detail === "COMPLETED") return "review";
  if (status === "EXPIRED" || (status === "FAILED" && detail === "EXPIRED")) return "expired";
  const failed = ["REJECTED_CLIENT", "NO_BALANCE", "CANCELED", "DATA_ERROR", "NO_WARRANTY"];
  if (failed.includes(status) || (status === "FAILED" && failed.includes(detail ?? ""))) return "failed";
  if (["IN_PROGRESS", "PENDING", "AWAITING_CONFIRMATION"].includes(status) &&
      (!detail || ["IN_PROGRESS", "AWAITING_CONFIRMATION"].includes(detail))) return "pending";
  return "review";
}

export class BindDebinClient {
  private token?: string;
  private readonly path: string;

  constructor(private readonly seller: BindSeller) {
    this.path = `/banks/${seller.bankId}/accounts/${seller.accountId}/${seller.viewId}/transaction-request-types/DEBIN`;
  }

  private async request(path: string, method = "GET", body?: unknown): Promise<unknown> {
    const login = path === "/login/jwt";
    if (!login && !this.token) {
      const { username, password } = this.seller;
      const response: unknown = await this.request("/login/jwt", "POST", { username, password });
      const auth = z.object({ token: z.string().min(1) }).safeParse(response);
      if (!auth.success) throw new DebinUnavailable();
      this.token = auth.data.token;
    }
    const response = await fetch(this.seller.api + path, {
      method,
      headers: {
        Accept: "application/json",
        ...(this.token ? { Authorization: `JWT ${this.token}` } : {}),
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    }).catch(() => { throw new DebinUnavailable(); });
    if (!response.ok) {
      if (method === "POST" && path.endsWith("/transaction-requests") && response.status === 409) {
        const problem = await response.json().catch(() => null);
        if (problem?.code === "TX022") throw new DebinRejected();
      }
      if (path.startsWith("/accounts/") && [400, 404, 409, 422].includes(response.status)) {
        throw new DebinInvalidAccount();
      }
      throw new DebinUnavailable();
    }
    if (method === "DELETE") return null;
    return response.json().catch(() => { throw new DebinUnavailable(); }) as Promise<unknown>;
  }

  async identify(alias: string, document: string): Promise<DebinAccount> {
    const result = accountSchema.safeParse(await this.request(`/accounts/alias/${encodeURIComponent(alias)}`));
    if (!result.success) throw new DebinInvalidAccount();
    const account = result.data;
    const owner = account.owners.find(({ id }) => id === document ||
      (/^\d{11}$/.test(id) && id.slice(2, 10) === document.padStart(8, "0")));
    if (!owner || account.account_routing.address === this.seller.sellerCbu) throw new DebinInvalidAccount();
    return {
      name: owner.display_name, document: owner.id, alias, type: account.type,
      cbu: account.account_routing.address, bank: account.bank_routing.address,
    };
  }

  async create(originId: string, buyerCbu: string, amount: string) {
    const raw = await this.request(`${this.path}/transaction-requests`, "POST", {
      origin_id: originId,
      to: { cbu: buyerCbu },
      value: { currency: "ARS", amount: Number(amount) },
      concept: "VAR",
      description: `Komanda ${originId}`,
      expiration: DEBIN_SECONDS / 60,
    });
    const parsed = z.object({
      id: identifier, type: z.literal("DEBIN"),
      details: z.object({ origin_id: z.literal(originId) }),
      from: z.object({ bank_id: z.literal(this.seller.bankId), account_id: z.literal(this.seller.accountId) }),
    }).safeParse(raw);
    if (!parsed.success) throw new DebinUnavailable();
    return parsed.data.id;
  }

  async check(expected: Parameters<typeof verifyDebin>[2], cancel: boolean): Promise<DebinResult> {
    const path = `${this.path}/${identifier.parse(expected.id)}`;
    const raw = await this.request(path);
    const state = verifyDebin(raw, this.seller, expected);
    if (!cancel || state !== "pending") return state;
    const { status, status_description } = paymentSchema.parse(raw);
    if ((status_description ?? status) === "AWAITING_CONFIRMATION") {
      await this.request(path, "DELETE");
      return verifyDebin(await this.request(path), this.seller, expected);
    }
    return state;
  }
}
