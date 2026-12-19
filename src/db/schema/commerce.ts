import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import {
  addonGroups,
  addonOptions,
  catalogCombos,
  catalogItems,
  type CatalogItemType,
} from "./catalog";
import { tenantLocations, tenants } from "./platform";
import { integrationAccounts } from "./integrations";

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
    .defaultNow()
    .notNull(),
};

export const carts = pgTable(
  "carts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    locationId: uuid("location_id").notNull(),
    status: text("status")
      .$type<"open" | "validated" | "checkout_started" | "converted" | "expired">()
      .default("open")
      .notNull(),
    currency: text("currency").notNull(),
    subtotal: numeric("subtotal", { precision: 12, scale: 2 }).notNull(),
    discountTotal: numeric("discount_total", { precision: 12, scale: 2 })
      .default("0")
      .notNull(),
    total: numeric("total", { precision: 12, scale: 2 }).notNull(),
    appliedDiscountCodeId: uuid("applied_discount_code_id"),
    discountMetadata: jsonb("discount_metadata").$type<{
      code: string;
      name: string;
      discountType: string;
      discountValue: string;
      savingsAmount: string;
      tenderRestriction?: string;
    }>(),
    catalogRevision: integer("catalog_revision").default(1).notNull(),
    verifiedAt: timestamp("verified_at", { withTimezone: true, mode: "date" }),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    version: integer("version").default(1).notNull(),
    ...timestamps,
  },
  (table) => [
    foreignKey({
      columns: [table.tenantId],
      foreignColumns: [tenants.id],
      name: "carts_tenant_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.tenantId, table.locationId],
      foreignColumns: [tenantLocations.tenantId, tenantLocations.id],
      name: "carts_location_fk",
    }).onDelete("restrict"),
    unique("carts_tenant_id_id_key").on(table.tenantId, table.id),
    index("carts_tenant_expires_idx").on(table.tenantId, table.expiresAt),
    index("carts_tenant_status_updated_idx").on(
      table.tenantId,
      table.status,
      table.updatedAt,
    ),
    index("carts_tenant_discount_idx").on(
      table.tenantId,
      table.appliedDiscountCodeId,
    ),
    check("carts_currency_check", sql`char_length(${table.currency}) = 3`),
    check("carts_amounts_check", sql`${table.subtotal} >= 0 and ${table.discountTotal} >= 0 and ${table.total} >= 0`),
    check("carts_version_check", sql`${table.version} > 0`),
  ],
);

export const cartLines = pgTable(
  "cart_lines",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    cartId: uuid("cart_id").notNull(),
    itemId: uuid("item_id"),
    comboId: uuid("combo_id"),
    itemType: text("item_type").$type<CatalogItemType>().default("unit").notNull(),
    quantity: integer("quantity").notNull(),
    nameSnapshot: text("name_snapshot").notNull(),
    unitPriceSnapshot: numeric("unit_price_snapshot", {
      precision: 12,
      scale: 2,
    }).notNull(),
    lineTotal: numeric("line_total", { precision: 12, scale: 2 }).notNull(),
    imageUrlSnapshot: text("image_url_snapshot"),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.tenantId, table.cartId],
      foreignColumns: [carts.tenantId, carts.id],
      name: "cart_lines_cart_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.tenantId, table.itemId],
      foreignColumns: [catalogItems.tenantId, catalogItems.id],
      name: "cart_lines_item_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.tenantId, table.comboId],
      foreignColumns: [catalogCombos.tenantId, catalogCombos.id],
      name: "cart_lines_combo_fk",
    }).onDelete("restrict"),
    unique("cart_lines_tenant_id_id_key").on(table.tenantId, table.id),
    index("cart_lines_tenant_cart_idx").on(table.tenantId, table.cartId),
    check(
      "cart_lines_one_resource_check",
      sql`((${table.itemId} is not null)::int + (${table.comboId} is not null)::int) = 1`,
    ),
    check("cart_lines_quantity_check", sql`${table.quantity} > 0`),
    check("cart_lines_item_type_check", sql`${table.itemType} in ('unit', 'weighted')`),
    check("cart_lines_amount_check", sql`${table.unitPriceSnapshot} >= 0 and ${table.lineTotal} >= 0`),
  ],
);

export const cartLineOptions = pgTable(
  "cart_line_options",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    cartLineId: uuid("cart_line_id").notNull(),
    addonGroupId: uuid("addon_group_id").notNull(),
    addonOptionId: uuid("addon_option_id").notNull(),
    nameSnapshot: text("name_snapshot").notNull(),
    priceDeltaSnapshot: numeric("price_delta_snapshot", {
      precision: 12,
      scale: 2,
    }).notNull(),
    quantity: integer("quantity").default(1).notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.tenantId, table.cartLineId],
      foreignColumns: [cartLines.tenantId, cartLines.id],
      name: "cart_line_options_line_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.tenantId, table.addonGroupId],
      foreignColumns: [addonGroups.tenantId, addonGroups.id],
      name: "cart_line_options_group_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.tenantId, table.addonOptionId],
      foreignColumns: [addonOptions.tenantId, addonOptions.id],
      name: "cart_line_options_option_fk",
    }).onDelete("restrict"),
    unique("cart_line_options_tenant_id_id_key").on(table.tenantId, table.id),
    index("cart_line_options_tenant_line_idx").on(
      table.tenantId,
      table.cartLineId,
    ),
    check("cart_line_options_quantity_check", sql`${table.quantity} > 0`),
  ],
);

export const paymentAttempts = pgTable(
  "payment_attempts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    cartId: uuid("cart_id").notNull(),
    integrationAccountId: uuid("integration_account_id").notNull(),
    debin: jsonb("debin").$type<import("@/features/payments/domain/debin").DebinAttempt>(),
    debinExpiresAt: timestamp("debin_expires_at", { withTimezone: true, mode: "date" }),
    debinNextCheckAt: timestamp("debin_next_check_at", { withTimezone: true, mode: "date" }),
    providerPreferenceId: text("provider_preference_id"),
    providerPaymentId: text("provider_payment_id"),
    status: text("status")
      .$type<
        | "initiated"
        | "processing"
        | "pending"
        | "approved"
        | "rejected"
        | "failed"
        | "duplicate"
        | "verification_required"
      >()
      .default("initiated")
      .notNull(),
    amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
    currency: text("currency").notNull(),
    customerSnapshot: jsonb("customer_snapshot").$type<Record<string, unknown>>().notNull(),
    notes: text("notes"),
    scheduledFor: timestamp("scheduled_for", { withTimezone: true, mode: "date" }),
    idempotencyKey: text("idempotency_key").notNull(),
    processedAt: timestamp("processed_at", { withTimezone: true, mode: "date" }),
    failureCode: text("failure_code"),
    ...timestamps,
  },
  (table) => [
    foreignKey({
      columns: [table.tenantId, table.cartId],
      foreignColumns: [carts.tenantId, carts.id],
      name: "payment_attempts_cart_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.tenantId, table.integrationAccountId],
      foreignColumns: [integrationAccounts.tenantId, integrationAccounts.id],
      name: "payment_attempts_integration_fk",
    }).onDelete("restrict"),
    unique("payment_attempts_tenant_id_id_key").on(table.tenantId, table.id),
    unique("payment_attempts_tenant_idempotency_key").on(
      table.tenantId,
      table.idempotencyKey,
    ),
    index("payment_attempts_tenant_payment_idx").on(
      table.tenantId,
      table.providerPaymentId,
    ),
    uniqueIndex("payment_attempts_debin_origin_uidx").on(sql`(${table.debin}->>'originId')`).where(sql`${table.debin} is not null`),
    uniqueIndex("payment_attempts_debin_id_uidx").on(table.providerPaymentId).where(sql`${table.debin} is not null`),
    index("payment_attempts_debin_check_idx").on(table.debinNextCheckAt).where(sql`${table.debinNextCheckAt} is not null`),
    check("payment_attempts_debin_check", sql`(${table.debin} is null and ${table.debinExpiresAt} is null and ${table.debinNextCheckAt} is null) or
      (${table.debin} is not null and ${table.debinExpiresAt} is not null and ${table.currency} = 'ARS' and ${table.providerPreferenceId} is null)`),
    check("payment_attempts_amount_check", sql`${table.amount} > 0`),
  ],
);

export const tenantOrders = pgTable(
  "orders",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    locationId: uuid("location_id").notNull(),
    cartId: uuid("cart_id").notNull(),
    paymentAttemptId: uuid("payment_attempt_id"),
    purchaseNumber: bigint("purchase_number", { mode: "bigint" }).notNull(),
    source: text("source")
      .$type<"mercadopago_webhook" | "admin_direct" | "storefront_cash" | "debin_spot">()
      .notNull(),
    fulfillmentStatus: text("fulfillment_status")
      .$type<"approved" | "preparing" | "ready" | "delivered" | "cancelled">()
      .default("approved")
      .notNull(),
    paymentStatus: text("payment_status")
      .$type<"pending" | "paid" | "failed" | "refunded" | "verification_required">()
      .notNull(),
    tender: text("tender")
      .$type<"cash" | "posnet" | "debin_spot">()
      .default("cash")
      .notNull(),
    customerSnapshot: jsonb("customer_snapshot").$type<Record<string, unknown>>().notNull(),
    notes: text("notes"),
    subtotal: numeric("subtotal", { precision: 12, scale: 2 }).notNull(),
    discountTotal: numeric("discount_total", { precision: 12, scale: 2 })
      .default("0")
      .notNull(),
    total: numeric("total", { precision: 12, scale: 2 }).notNull(),
    discountSnapshot: jsonb("discount_snapshot").$type<{
      discountId: string;
      code: string;
      name: string;
      discountType: string;
      discountValue: string;
      amountDeducted: string;
    }>(),
    pickupPin: text("pickup_pin"),
    estimatedWaitMinutes: integer("estimated_wait_minutes"),
    estimatedReadyAt: timestamp("estimated_ready_at", { withTimezone: true, mode: "date" }),
    scheduledFor: timestamp("scheduled_for", { withTimezone: true, mode: "date" }),
    paymentExpiresAt: timestamp("payment_expires_at", { withTimezone: true, mode: "date" }),
    currency: text("currency").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    approvedAt: timestamp("approved_at", { withTimezone: true, mode: "date" }),
    deliveredAt: timestamp("delivered_at", { withTimezone: true, mode: "date" }),
    version: integer("version").default(1).notNull(),
    ...timestamps,
  },
  (table) => [
    foreignKey({
      columns: [table.tenantId],
      foreignColumns: [tenants.id],
      name: "orders_tenant_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.tenantId, table.locationId],
      foreignColumns: [tenantLocations.tenantId, tenantLocations.id],
      name: "orders_location_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.tenantId, table.cartId],
      foreignColumns: [carts.tenantId, carts.id],
      name: "orders_cart_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.tenantId, table.paymentAttemptId],
      foreignColumns: [paymentAttempts.tenantId, paymentAttempts.id],
      name: "orders_payment_attempt_fk",
    }).onDelete("restrict"),
    unique("orders_tenant_id_id_key").on(table.tenantId, table.id),
    unique("orders_tenant_purchase_number_key").on(
      table.tenantId,
      table.purchaseNumber,
    ),
    unique("orders_tenant_idempotency_key").on(
      table.tenantId,
      table.idempotencyKey,
    ),
    index("orders_tenant_fulfillment_idx").on(
      table.tenantId,
      table.fulfillmentStatus,
      table.approvedAt,
    ),
    index("orders_tenant_created_idx").on(table.tenantId, table.createdAt),
    check(
      "orders_source_check",
      sql`${table.source} in ('mercadopago_webhook', 'admin_direct', 'storefront_cash','debin_spot')`,
    ),
    check(
      "orders_fulfillment_status_check",
      sql`${table.fulfillmentStatus} in ('approved', 'preparing', 'ready', 'delivered', 'cancelled')`,
    ),
    check(
      "orders_payment_status_check",
      sql`${table.paymentStatus} in ('pending', 'paid', 'failed', 'refunded', 'verification_required')`,
    ),
    check("orders_tender_check", sql`${table.tender} in ('cash', 'posnet', 'debin_spot')`),
    check("orders_currency_check", sql`char_length(${table.currency}) = 3`),
    check(
      "orders_amounts_check",
      sql`${table.subtotal} >= 0 and ${table.discountTotal} >= 0 and ${table.total} >= 0`,
    ),
    check("orders_version_check", sql`${table.version} > 0`),
  ],
);

export const orderLines = pgTable(
  "order_lines",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    orderId: uuid("order_id").notNull(),
    sourceItemId: uuid("source_item_id"),
    sourceComboId: uuid("source_combo_id"),
    itemType: text("item_type").$type<CatalogItemType>().default("unit").notNull(),
    name: text("name").notNull(),
    quantity: integer("quantity").notNull(),
    unitPrice: numeric("unit_price", { precision: 12, scale: 2 }).notNull(),
    lineTotal: numeric("line_total", { precision: 12, scale: 2 }).notNull(),
    imageUrl: text("image_url"),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.tenantId, table.orderId],
      foreignColumns: [tenantOrders.tenantId, tenantOrders.id],
      name: "order_lines_order_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.tenantId, table.sourceItemId],
      foreignColumns: [catalogItems.tenantId, catalogItems.id],
      name: "order_lines_item_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.tenantId, table.sourceComboId],
      foreignColumns: [catalogCombos.tenantId, catalogCombos.id],
      name: "order_lines_combo_fk",
    }).onDelete("restrict"),
    unique("order_lines_tenant_id_id_key").on(table.tenantId, table.id),
    index("order_lines_tenant_order_idx").on(table.tenantId, table.orderId),
    check("order_lines_quantity_check", sql`${table.quantity} > 0`),
    check("order_lines_item_type_check", sql`${table.itemType} in ('unit', 'weighted')`),
    check(
      "order_lines_amount_check",
      sql`${table.unitPrice} >= 0 and ${table.lineTotal} >= 0`,
    ),
  ],
);

export const orderLineOptions = pgTable(
  "order_line_options",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    orderLineId: uuid("order_line_id").notNull(),
    addonGroupId: uuid("addon_group_id"),
    addonOptionId: uuid("addon_option_id"),
    name: text("name").notNull(),
    priceDelta: numeric("price_delta", { precision: 12, scale: 2 }).notNull(),
    quantity: integer("quantity").default(1).notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.tenantId, table.orderLineId],
      foreignColumns: [orderLines.tenantId, orderLines.id],
      name: "order_line_options_line_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.tenantId, table.addonGroupId],
      foreignColumns: [addonGroups.tenantId, addonGroups.id],
      name: "order_line_options_group_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.tenantId, table.addonOptionId],
      foreignColumns: [addonOptions.tenantId, addonOptions.id],
      name: "order_line_options_option_fk",
    }).onDelete("restrict"),
    unique("order_line_options_tenant_id_id_key").on(table.tenantId, table.id),
    index("order_line_options_tenant_line_idx").on(
      table.tenantId,
      table.orderLineId,
    ),
    check("order_line_options_quantity_check", sql`${table.quantity} > 0`),
  ],
);

export type CashShiftStatus = "open" | "closed";

export const cashShifts = pgTable(
  "cash_shifts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    locationId: uuid("location_id"),
    registerIdentifier: text("register_identifier").default("default").notNull(),
    openedByUserId: text("opened_by_user_id").notNull(),
    openingBalance: numeric("opening_balance", { precision: 12, scale: 2 }).default("0.00").notNull(),
    closingBalance: numeric("closing_balance", { precision: 12, scale: 2 }),
    expectedCash: numeric("expected_cash", { precision: 12, scale: 2 }),
    status: text("status").$type<CashShiftStatus>().default("open").notNull(),
    openedAt: timestamp("opened_at", { withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
    closedAt: timestamp("closed_at", { withTimezone: true, mode: "date" }),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.tenantId],
      foreignColumns: [tenants.id],
      name: "cash_shifts_tenant_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.tenantId, table.locationId],
      foreignColumns: [tenantLocations.tenantId, tenantLocations.id],
      name: "cash_shifts_location_fk",
    }).onDelete("restrict"),
    unique("cash_shifts_tenant_id_id_key").on(table.tenantId, table.id),
    uniqueIndex("cash_shifts_one_open_per_register_uidx")
      .on(table.tenantId, table.locationId, table.registerIdentifier)
      .where(sql`${table.status} = 'open'`),
    index("cash_shifts_tenant_status_idx").on(table.tenantId, table.status, table.openedAt),
    check("cash_shifts_status_check", sql`${table.status} in ('open', 'closed')`),
    check("cash_shifts_opening_balance_check", sql`${table.openingBalance} >= 0`),
  ],
);
