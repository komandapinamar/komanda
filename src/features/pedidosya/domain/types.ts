export const rejectReasons = [
  "ITEM_UNAVAILABLE",
  "CLOSED",
  "TOO_BUSY",
  "MENU_ACCOUNT_SETTINGS",
  "TECHNICAL_PROBLEM",
] as const;

export type RejectReason = (typeof rejectReasons)[number];
export type DeliveryKind = "rider" | "vendor" | "pickup";
export type Action = "accept" | "reject" | "ready" | "picked_up";
export type CallbackUrls = Partial<Record<Action, string>>;

export type PedidosYaInfo = {
  code: string;
  shortCode?: string;
  delivery: DeliveryKind;
  address?: string;
  promisedAt?: string;
  expiresAt?: string;
  preOrder: boolean;
  test: boolean;
  collectFromCustomer?: string;
  payRestaurant?: string;
  courierArrived?: boolean;
  stockWarning?: boolean;
  printVia: "pos" | "agent";
  pendingAction?: Action;
  syncError?: "expired" | "not_confirmed" | "configuration";
};

export type PendingAction = {
  id: string;
  type: Action;
  acceptanceTime?: string;
  reason?: RejectReason;
  attempts: number;
  startedAt: string;
  leaseId?: string;
};

// Only info is safe to serialize on the administrative order API.
export type PedidosYaOrder = {
  info: PedidosYaInfo;
  remoteId: string;
  platformRestaurantId: string;
  callbacks: CallbackUrls;
  action?: PendingAction;
  reserved: Record<string, number>;
};

export type CatalogStatus =
  | "queued"
  | "submitting"
  | "submitted"
  | "in_progress"
  | "done"
  | "failed"
  | "done_with_errors"
  | "empty";

export type VendorSync = {
  remoteId: string;
  requestId?: string;
  importId?: string;
  digest?: string;
  catalogStatus?: CatalogStatus;
  changedAt?: string;
  checkAfter?: string;
  availability?: "queued" | "updating" | "open" | "closed" | "failed";
  availabilityAt?: string;
  availabilityRequest?: string;
  availabilityRetryAt?: string;
  closures?: { start: string; end?: string | null }[];
};

export type ChannelView = {
  flow: "direct" | "indirect";
  catalog: boolean;
  availability: boolean;
  catalogStatus?: CatalogStatus;
  changedAt?: string;
  storeStatus?: VendorSync["availability"];
  environment: "staging" | "production";
};
