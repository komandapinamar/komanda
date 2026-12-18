import "server-only";
import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { mcpGrants, orderLines, tenantOrders } from "@/db/schema";
import { BillingRepository } from "@/features/billing/infrastructure/billing.repository";
import { mpAnalyticsState } from "@/features/analytics/infrastructure/analytics-collection";
import { catalogImportRowSchema } from "@/features/catalog/domain/catalog-import";
import { CatalogRepository } from "@/features/catalog/infrastructure/catalog.repository";
import { backofficePath } from "@/features/tenancy/web/backoffice-path";
import { issuer } from "../domain/oauth";
import type { Scope } from "../domain/permissions";
import { audit, type AgentSession } from "./grants";

const period = z.strictObject({
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
});
const ranking = period.extend({ sortBy: z.enum(["quantity", "revenue"]).optional() });
const order = z.strictObject({
  purchaseNumber: z
    .string()
    .regex(/^[1-9][0-9]{0,18}$/)
    .refine((n) => n.length < 19 || n <= "9223372036854775807"),
});
export function dateRange(input: z.infer<typeof period>) {
  const to = input.to ? new Date(input.to) : new Date();
  const from = input.from ? new Date(input.from) : new Date(to.getTime() - 7 * 86400_000);
  const length = to.getTime() - from.getTime();
  return length > 0 && length <= 93 * 86400_000 ? { from, to } : null;
}

async function lookupOrder({ tx, context }: AgentSession, number: string) {
  const tenantId = context.tenantId;
  // Project only the fields that may leave Komanda, even for an owner.
  const [row] = await tx
    .select({
      id: tenantOrders.id,
      fulfillmentStatus: tenantOrders.fulfillmentStatus,
      paymentStatus: tenantOrders.paymentStatus,
      createdAt: tenantOrders.createdAt,
      estimatedReadyAt: tenantOrders.estimatedReadyAt,
      total: tenantOrders.total,
      currency: tenantOrders.currency,
    })
    .from(tenantOrders)
    .where(and(eq(tenantOrders.tenantId, tenantId), eq(tenantOrders.purchaseNumber, BigInt(number))));
  if (!row) return { found: false, purchaseNumber: number };
  const { id, ...summary } = row;
  const lines = await tx
    .select({
      name: orderLines.name,
      quantity: orderLines.quantity,
      lineTotal: orderLines.lineTotal,
    })
    .from(orderLines)
    .where(and(eq(orderLines.tenantId, tenantId), eq(orderLines.orderId, id)))
    .orderBy(asc(orderLines.createdAt));
  return { found: true, purchaseNumber: number, ...summary, lines };
}

async function propose(session: AgentSession, product: z.infer<typeof catalogImportRowSchema>) {
  const { tx, context, business, grantId } = session;
  const repository = new CatalogRepository(tx, context.tenantId);
  if (business.currency !== "ARS" || !(await repository.hasCatalogEntitlement())) {
    return { error: "El catálogo no admite esta operación." };
  }
  const proposal = {
    id: randomUUID(),
    expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
    product,
  };
  await tx
    .update(mcpGrants)
    .set({ proposal })
    .where(and(eq(mcpGrants.tenantId, context.tenantId), eq(mcpGrants.id, grantId)));
  return {
    status: "pending_confirmation",
    product,
    currency: "ARS",
    expiresAt: proposal.expiresAt,
    reviewUrl:
      issuer() + backofficePath(business.slug) + "?agentDraft=" + proposal.id + "#komanda-agent",
    instructions:
      "Mostrá el enlace para confirmar en Komanda. Todavía no se creó ni publicó ningún producto.",
  };
}

const rangeHelp = "Fechas ISO 8601 con zona horaria, hasta 93 días. Por defecto, últimos siete días.";
function tool<T extends z.ZodType>(
  name: string,
  description: string,
  scope: Scope,
  schema: T,
  run: (session: AgentSession, args: z.infer<T>) => Promise<object>,
) {
  const securitySchemes = [{ type: "oauth2", scopes: [scope] }];
  return {
    name,
    scope,
    metadata: {
      name,
      description,
      inputSchema: z.toJSONSchema(schema, { io: "input", target: "draft-7" }),
      annotations: {
        readOnlyHint: scope !== "catalog:draft",
        destructiveHint: false,
        openWorldHint: false,
      },
      securitySchemes,
      _meta: { securitySchemes },
    },
    async execute(session: AgentSession, args: unknown) {
      if (!session.permissions.includes(scope)) {
        await audit(session.tx, session.context, session.grantId, name, "denied");
        return null;
      }
      const input = schema.safeParse(args);
      if (!input.success) return { error: "Parámetros inválidos. Revisá el esquema de la herramienta." };
      const output = await run(session, input.data);
      await audit(
        session.tx,
        session.context,
        session.grantId,
        name,
        "error" in output ? "denied" : "allowed",
      );
      return { business: session.business.name, timezone: session.business.timezone, ...output };
    },
  };
}

export const tools = [
  tool(
    "get_sales_metrics",
    "Ventas cobradas, descuentos, pedidos pagos y ticket promedio del negocio. " + rangeHelp,
    "analytics:read",
    period,
    async ({ tx, context, business }, args) => {
      const range = dateRange(args);
      if (!range) return { error: rangeHelp };
      const summary = await new BillingRepository(tx, context.tenantId).getFinancialSummary(
        range.from,
        range.to,
      );
      return {
        ...range,
        currency: business.currency,
        ...(await mpAnalyticsState(tx, context.tenantId)),
        ...summary,
      };
    },
  ),
  tool(
    "get_top_products",
    "Diez productos más vendidos del negocio por unidades o facturación. " + rangeHelp,
    "analytics:read",
    ranking,
    async ({ tx, context, business }, args) => {
      const range = dateRange(args);
      if (!range) return { error: rangeHelp };
      const sortBy = args.sortBy ?? "quantity";
      const rows = await new BillingRepository(tx, context.tenantId).getTopSellingProducts({
        ...range,
        sortBy,
        limit: 10,
      });
      return {
        ...range,
        sortBy,
        currency: business.currency,
        ...(await mpAnalyticsState(tx, context.tenantId)),
        products: rows.map(({ productName, categoryName, totalRevenue, totalQuantity }) => ({
          productName,
          categoryName,
          totalRevenue,
          totalQuantity,
        })),
      };
    },
  ),
  tool(
    "get_order",
    "Consultar un pedido por número de compra sin el signo #. Devuelve estado, pago, fechas, total y artículos.",
    "orders:read",
    order,
    (session, args) => lookupOrder(session, args.purchaseNumber),
  ),
  tool(
    "prepare_product_draft",
    "Preparar una propuesta de producto unitario en ARS. Precio en texto con dos decimales. Reemplaza la propuesta pendiente de esta conexión. Devolvé el enlace de confirmación al usuario. No guarda en el catálogo ni publica.",
    "catalog:draft",
    catalogImportRowSchema,
    propose,
  ),
];
