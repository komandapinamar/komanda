export type Category = {
  documentId: string;
  name: string;
  menu_items: MenuItem[] | null;
  combos: Combo[] | null;
};

export type ComboItemSummary = {
  itemId: string;
  name: string;
  quantity: number;
};

export type ComboMediaSlot = {
  itemId: string;
  name: string;
  quantity: number;
  image: string | null;
  videoUrl: string | null;
};

export type Combo = {
  documentId: string;
  name: string;
  price: number;
  description: string | null;
  image: string;
  category: Category | null;
  menu_items: MenuItem[] | null;
  items?: ComboItemSummary[];
  comboMedia?: ComboMediaSlot[];
};

export type ProductModifierOption = {
  id: string;
  name: string;
  description?: string | null;
  priceDelta?: number;
};

export type ProductModifierGroup = {
  id: string;
  name: string;
  required?: boolean;
  minSelect?: number;
  maxSelect?: number;
  options: ProductModifierOption[];
};

export type MenuItem = {
  documentId: string;
  kind?: "item" | "combo";
  name: string;
  price: number;
  basePrice?: number;
  description: string | null;
  image: string;
  category: Category | null;
  combos: Combo[] | null;
  videoUrl?: string | null;
  comboMedia?: ComboMediaSlot[];
  hasOptions?: boolean;
  modifierGroups?: ProductModifierGroup[] | null;
  selectedOptionIds?: string[];
  selectedOptionSummary?: string | null;
  selectedOptions?: ProductModifierOption[];
};

export type CartLine = {
  item: MenuItem;
  quantity: number;
  lineId?: string;
};

export type CartSnapshotLine = {
  documentId: string;
  kind?: "item" | "combo";
  quantity: number;
  name: string;
  unitPrice: number;
  image: string;
  optionIds?: string[];
  note?: string;
};

export type CartSyncStatus = "idle" | "syncing" | "ready" | "error";

export type OfficialCartLine = {
  id?: string;
  documentId: string;
  kind?: "item" | "combo";
  quantity: number;
  name: string;
  unitPrice: number;
  lineTotal: number;
  image: string;
  available: boolean;
  note?: string;
  optionIds?: string[];
  optionNames?: string[];
  selectedOptions?: ProductModifierOption[];
};

export type AppliedDiscountInfo = {
  code: string;
  name: string;
  discountType: "percentage" | "fixed_amount";
  discountValue: string;
  savingsAmount?: string | number;
  tenderRestriction?: string;
};

import type { OpeningHours } from "@/features/tenancy/domain/opening-hours";

export type OfficialCart = {
  id: string;
  currency: string;
  items: OfficialCartLine[];
  subtotal: number;
  discountTotal: number;
  total: number;
  appliedDiscount?: AppliedDiscountInfo | null;
  version?: number;
  updatedAt?: string;
  expiresAt?: string;
  openingHours?: OpeningHours;
  timezone?: string;
};

export type CustomerInfo = {
  name: string;
  email?: string;
  phone?: string;
  whatsappReadyOptIn?: boolean;
};

export type OrderSource = "mercadopago_webhook" | "admin_direct" | "storefront_cash" | "pedidosya";

export type CheckoutFormValues = {
  customer: CustomerInfo;
  notes: string;
};

export type AdminDashboardLineOption = {
  name: string;
  priceDelta: string;
  quantity: number;
};

export type AdminDashboardLine = {
  id: string;
  name: string;
  quantity: number;
  unitPrice: string;
  lineTotal: string;
  note: string | null;
  options: AdminDashboardLineOption[];
};

export type AdminDashboardOrder = {
  id: string;
  purchaseNumber: string;
  status: OrderStatus;
  paymentStatus?: "pending" | "paid" | "failed" | "refunded" | "verification_required";
  customer: CustomerInfo;
  notes: string | null;
  source: OrderSource | null;
  lines: AdminDashboardLine[];
  subtotal: string;
  discountTotal: string;
  total: string;
  currency: string;
  tender?: "cash" | "posnet" | "pedidosya" | null;
  pedidosYa?: import("@/features/pedidosya/domain/types").PedidosYaInfo;
  pickupPin?: string | null;
  scheduledFor?: string | null;
  paymentExpiresAt?: string | null;
  approvedAt: string | null;
  deliveredAt?: string | null;
  createdAt: string;
  updatedAt: string;
  version?: number;
};

export type AdminOrdersStreamPayload = {
  orders: AdminDashboardOrder[];
  generatedAt: string;
};

export type OrderStatus =
  | "awaiting_acceptance"
  | "approved"
  | "preparing"
  | "ready"
  | "delivered"
  | "cancelled";

export type PrintJobStatus = "pending" | "processing" | "printed" | "failed";

export type CreatePaymentSessionPayload = {
  cartId: string;
  customer: CustomerInfo;
  notes?: string;
  scheduledFor?: string | null;
  cartVersion?: number;
};

export type PaymentSession = {
  paymentId: string;
  preferenceId: string;
  initPoint: string;
  sandboxInitPoint?: string;
  cartId: string;
  amount: number;
  currency: string;
};
