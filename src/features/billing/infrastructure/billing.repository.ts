import { includedOrder } from "@/features/analytics/infrastructure/analytics-collection";
import { and, eq, gte, inArray, lt, lte, sql } from "drizzle-orm";
import {
  billingDocuments,
  catalogCategories,
  catalogCombos,
  catalogItems,
  orderLines,
  tenantOrders,
  type FiscalDocumentType,
  type CustomerDocType,
} from "@/db/schema";
import type { TenantTransaction } from "@/db/tenant-transaction";
import type { OrderSource } from "@/features/orders/infrastructure/order.repository";

export class BillingRepository {
  constructor(
    private readonly transaction: TenantTransaction,
    private readonly tenantId: string,
  ) {}

  async getNextDocumentNumber(
    pointOfSale: number,
    documentType: FiscalDocumentType,
  ): Promise<bigint> {
    const [row] = await this.transaction
      .select({
        maxNumber: sql<string | null>`max(${billingDocuments.documentNumber})::text`,
      })
      .from(billingDocuments)
      .where(
        and(
          eq(billingDocuments.tenantId, this.tenantId),
          eq(billingDocuments.pointOfSale, pointOfSale),
          eq(billingDocuments.documentType, documentType),
        ),
      );

    const current = row?.maxNumber ? BigInt(row.maxNumber) : BigInt(0);
    return current + BigInt(1);
  }

  async issueDocument(
    input: {
      orderId: string;
      locationId?: string | null;
      documentType?: FiscalDocumentType;
      pointOfSale?: number;
      customerDocType?: CustomerDocType;
      customerDocNumber?: string | null;
      customerName?: string | null;
    },
  ) {
    const [order] = await this.transaction
      .select()
      .from(tenantOrders)
      .where(
        and(
          eq(tenantOrders.tenantId, this.tenantId),
          eq(tenantOrders.id, input.orderId),
        ),
      )
      .limit(1);

    if (!order) {
      throw new Error(`Order ${input.orderId} not found for billing issuance.`);
    }

    const documentType = input.documentType ?? "ticket_interno";
    const pointOfSale = input.pointOfSale ?? 1;

    const documentNumber = await this.getNextDocumentNumber(
      pointOfSale,
      documentType,
    );

    const total = Number(order.total);
    const discount = Number(order.discountTotal);
    // Standard VAT assumption for Argentina (21% or 0% depending on setup, default net + vat = total)
    const net = Number((total / 1.21).toFixed(2));
    const vat = Number((total - net).toFixed(2));

    const [document] = await this.transaction
      .insert(billingDocuments)
      .values({
        tenantId: this.tenantId,
        locationId: input.locationId ?? order.locationId,
        orderId: order.id,
        documentType,
        pointOfSale,
        documentNumber,
        currency: order.currency,
        netAmount: net.toFixed(2),
        vatAmount: vat.toFixed(2),
        discountAmount: discount.toFixed(2),
        totalAmount: order.total,
        customerDocType: input.customerDocType ?? "CF",
        customerDocNumber: input.customerDocNumber ?? null,
        customerName: input.customerName ?? null,
        fiscalStatus: "internal_issued",
        issuedAt: new Date(),
      })
      .returning();

    return document;
  }

  async getFinancialSummary(from: Date, to: Date, sourceFilter?: string) {
    const conditions = [
      eq(tenantOrders.tenantId, this.tenantId),
      includedOrder(this.tenantId),
      gte(tenantOrders.createdAt, from),
      lte(tenantOrders.createdAt, to),
      inArray(tenantOrders.paymentStatus, ["paid"]),
      sql`${tenantOrders.fulfillmentStatus} != 'cancelled'`,
    ];

    if (sourceFilter && sourceFilter !== "all") {
      conditions.push(eq(tenantOrders.source, sourceFilter as OrderSource));
    }

    const [orderSummary] = await this.transaction
      .select({
        totalRevenue: sql<string>`coalesce(sum(${tenantOrders.total}), '0')::text`,
        subtotal: sql<string>`coalesce(sum(${tenantOrders.subtotal}), '0')::text`,
        totalDiscounts: sql<string>`coalesce(sum(${tenantOrders.discountTotal}), '0')::text`,
        paidOrdersCount: sql<number>`count(*)::int`,
        avgOrderValue: sql<string>`coalesce(round(avg(${tenantOrders.total}), 2), '0')::text`,
      })
      .from(tenantOrders)
      .where(and(...conditions));

    const revenueBySource = await this.transaction
      .select({
        source: tenantOrders.source,
        totalRevenue: sql<string>`coalesce(sum(${tenantOrders.total}), '0')::text`,
        orderCount: sql<number>`count(*)::int`,
      })
      .from(tenantOrders)
      .where(and(...conditions))
      .groupBy(tenantOrders.source);

    return {
      totalRevenue: orderSummary?.totalRevenue ?? "0",
      subtotal: orderSummary?.subtotal ?? "0",
      totalDiscounts: orderSummary?.totalDiscounts ?? "0",
      paidOrdersCount: orderSummary?.paidOrdersCount ?? 0,
      avgOrderValue: orderSummary?.avgOrderValue ?? "0",
      revenueBySource: revenueBySource.map((r) => ({
        source: r.source,
        revenue: r.totalRevenue,
        orders: r.orderCount,
      })),
    };
  }

  async getRevenueTimeline(
    from: Date,
    to: Date,
    granularity: "hour" | "day" = "day",
    sourceFilter?: string,
  ) {
    const truncUnit = granularity === "hour" ? "hour" : "day";
    const dateTruncExpr = sql`date_trunc('${sql.raw(truncUnit)}', ${tenantOrders.createdAt})`;
    const bucketSql = sql<string>`to_char(${dateTruncExpr}, 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;

    const conditions = [
      eq(tenantOrders.tenantId, this.tenantId),
      includedOrder(this.tenantId),
      gte(tenantOrders.createdAt, from),
      lte(tenantOrders.createdAt, to),
      eq(tenantOrders.paymentStatus, "paid"),
      sql`${tenantOrders.fulfillmentStatus} != 'cancelled'`,
    ];

    if (sourceFilter && sourceFilter !== "all") {
      conditions.push(eq(tenantOrders.source, sourceFilter as OrderSource));
    }

    const rows = await this.transaction
      .select({
        bucket: bucketSql,
        revenue: sql<string>`coalesce(sum(${tenantOrders.total}), '0')::text`,
        ordersCount: sql<number>`count(*)::int`,
      })
      .from(tenantOrders)
      .where(and(...conditions))
      .groupBy(dateTruncExpr)
      .orderBy(sql`${dateTruncExpr} asc`);

    return rows;
  }

  async getTopSellingProducts(input: {
    from: Date;
    to: Date;
    locationId?: string;
    categoryId?: string;
    source?: string;
    sortBy?: "quantity" | "revenue";
    limit?: number | "all";
  }) {
    const fullReport = input.limit === "all";
    const conditions = [
      eq(tenantOrders.tenantId, this.tenantId),
      includedOrder(this.tenantId),
      gte(tenantOrders.createdAt, input.from),
      // Postgres timestamps may carry microseconds within the last requested millisecond.
      fullReport ? lt(tenantOrders.createdAt, new Date(input.to.getTime() + 1)) : lte(tenantOrders.createdAt, input.to),
      eq(tenantOrders.paymentStatus, "paid"),
      sql`${tenantOrders.fulfillmentStatus} != 'cancelled'`,
    ];

    if (input.locationId) {
      conditions.push(eq(tenantOrders.locationId, input.locationId));
    }
    if (input.source && input.source !== "all") {
      conditions.push(eq(tenantOrders.source, input.source as OrderSource));
    }

    // Keep renamed products together while preserving the snapshot for uncatalogued lines.
    const productName = fullReport
      ? sql<string>`coalesce(${catalogItems.name}, ${catalogCombos.name}, ${orderLines.name})`
      : orderLines.name;
    const categoryId = fullReport
      ? sql`coalesce(${catalogItems.categoryId}, ${catalogCombos.categoryId})`
      : catalogItems.categoryId;
    if (input.categoryId) {
      conditions.push(eq(catalogCategories.id, input.categoryId));
    }

    const orderColumn =
      input.sortBy === "revenue"
        ? sql`sum(${orderLines.lineTotal}) desc`
        : sql`sum(${orderLines.quantity}) desc`;

    const query = this.transaction
      .select({
        productName,
        sourceItemId: orderLines.sourceItemId,
        sourceComboId: orderLines.sourceComboId,
        categoryName: catalogCategories.name,
        totalQuantity: sql<number>`sum(${orderLines.quantity})::int`,
        totalRevenue: sql<string>`coalesce(sum(${orderLines.lineTotal}), '0')::text`,
      })
      .from(orderLines)
      .innerJoin(
        tenantOrders,
        and(
          eq(tenantOrders.tenantId, orderLines.tenantId),
          eq(tenantOrders.id, orderLines.orderId),
        ),
      )
      .leftJoin(
        catalogItems,
        and(
          eq(catalogItems.tenantId, orderLines.tenantId),
          eq(catalogItems.id, orderLines.sourceItemId),
        ),
      )
      .leftJoin(
        catalogCombos,
        and(
          eq(catalogCombos.tenantId, orderLines.tenantId),
          eq(catalogCombos.id, orderLines.sourceComboId),
        ),
      )
      .leftJoin(
        catalogCategories,
        and(
          eq(catalogCategories.tenantId, orderLines.tenantId),
          eq(catalogCategories.id, categoryId),
        ),
      )
      .where(and(...conditions))
      .groupBy(
        productName,
        orderLines.sourceItemId,
        orderLines.sourceComboId,
        catalogCategories.name,
      )
      .orderBy(orderColumn, productName, orderLines.sourceItemId, orderLines.sourceComboId);

    return input.limit === "all" ? query : query.limit(input.limit ?? 10);
  }
}
