export class DebinConflict extends Error {}
export class DebinUnavailable extends Error {}
export class DebinInvalidAccount extends Error {}

export const DEBIN_SECONDS = 600;

export type DebinAttempt = {
  originId: string;
  channel: "web" | "kiosk";
  merchant: string;
  cartVersion: number;
  attempts: number;
  confirmationId?: string;
  target?: string;
  dispatched?: boolean;
  cancelRequested?: boolean;
};

export type DebinSession = {
  paymentAttemptId: string;
  cartId: string;
  amount: string;
  currency: "ARS";
  method: "debin_spot";
  expiresAt: string;
};

export type DebinAccount = {
  alias: string;
  document: string;
  name: string;
  type: string;
  bank: string;
  cbu: string;
};

export type DebinState = {
  status: "ready" | "pending" | "approved" | "failed" | "expired" | "verification_required";
  channel: "web" | "kiosk";
  amount: string;
  merchant: string;
  expiresAt: string;
  orderId?: string;
  tenantId?: string;
  pickupPin?: string;
};

export type DebinSettings = {
  available: boolean;
  enabled: boolean;
  merchant: string | null;
  reviews: { id: string; amount: string; createdAt: string; originId: string; paymentId: string | null }[];
};
