import { moneyToCents } from "@/features/cart/domain/cart.rules";

export type AliasConfig = { alias: string; holder: string } & (
  | { challenge: { amount: string; startedAt: string; expiresAt: string } }
  | { verifiedAt: string }
);

export type AliasQuote = {
  alias: string;
  holder: string;
  sellerId: string;
  originalAmount: string;
  cartVersion: number;
  verifiedAt: string;
};

export type AliasStatus =
  | {
      status: "pending";
      alias: string;
      holder: string;
      amount: string;
      originalAmount: string;
      expiresAt: string;
    }
  | { status: "approved"; orderId: string; tenantId: string; pickupPin: string }
  | { status: "expired" | "verification_required" };

export interface TransferWindow {
  amount: string;
  sellerId: string;
  startsAt: number;
  expiresAt: number;
}

export type TransferPayment = {
  id?: string | number;
  collector_id?: string | number;
  payer?: { id?: string | number | null } | null;
  operation_type?: string;
  payment_method_id?: string;
  live_mode?: boolean;
  currency_id?: string;
  status?: string;
  status_detail?: string;
  transaction_amount?: string | number;
  transaction_amount_refunded?: string | number;
  date_created?: string | null;
  date_approved?: string | null;
  preference_id?: string | null;
  metadata?: Record<string, unknown> | null;
};

// Avoid common round amounts even for the first sale. Discounts never exceed ARS 0.99.
export function reserveAmount(total: number, used: Set<number>, offset: number) {
  const size = Math.min(total, 100);
  for (let i = 0; i < size; i++) {
    const cents = total - ((offset + i) % size);
    if (cents % 100 !== 0 && !used.has(cents)) return cents;
  }
  return null;
}

export function matchingCredit(p: TransferPayment, window: TransferWindow) {
  const amount = String(p.transaction_amount);
  const created = Date.parse(p.date_created ?? "");
  const approved = Date.parse(p.date_approved ?? "");
  return (
    /^[1-9]\d*$/.test(String(p.id)) &&
    (typeof p.id !== "number" || Number.isSafeInteger(p.id)) &&
    p.live_mode === true &&
    p.status === "approved" &&
    p.status_detail === "accredited" &&
    String(p.collector_id) === window.sellerId &&
    ((p.operation_type === "money_transfer" && String(p.payer?.id) !== window.sellerId) ||
      (p.operation_type === "account_fund" && p.payment_method_id?.toLowerCase() === "cvu")) &&
    !p.preference_id &&
    !p.metadata?.paymentAttemptId &&
    !p.metadata?.payment_attempt_id &&
    Number(p.transaction_amount_refunded ?? 0) === 0 &&
    p.currency_id === "ARS" &&
    /^\d{1,10}(?:\.\d{1,2})?$/.test(amount) &&
    moneyToCents(amount) === moneyToCents(window.amount) &&
    created >= window.startsAt &&
    approved >= created &&
    approved < window.expiresAt
  );
}

// A CVU credit can carry the collector's own ID as payer. It is still a
// competing credit for this amount, even though it cannot authorize a sale.
export function transferMatches(payments: TransferPayment[], window: TransferWindow) {
  return [...new Set(payments.filter((p) => matchingCredit(p, window)).map((p) => String(p.id)))];
}

export function incomingTransfer(p: TransferPayment, window: TransferWindow) {
  if (!matchingCredit(p, window)) return false;
  if (p.operation_type !== "account_fund") return true;
  const payer = p.payer?.id;
  return (
    /^[1-9]\d*$/.test(String(payer)) &&
    (typeof payer !== "number" || Number.isSafeInteger(payer)) &&
    String(payer) !== window.sellerId
  );
}

export type AliasSession = {
  paymentAttemptId: string;
  cartId: string;
  amount: string;
  currency: "ARS";
  method: "mp_alias";
  expiresAt: string;
};
