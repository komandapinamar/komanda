import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { catalogItems, catalogCombos, comboItems } from "@/db/schema";
import type { TenantTransaction } from "@/db/tenant-transaction";
import { OrderConflictError } from "@/features/orders/application/order-errors";
import type { OrderView } from "@/features/orders/infrastructure/order.repository";
import { orderOptions, type Dispatch } from "../domain/dispatch";
import type { PedidosYaOrder } from "../domain/types";

export async function mapProducts(tx: TenantTransaction, tenantId: string, order: Dispatch) {
  const ids = order.products.flatMap((p) =>
    z.uuid().safeParse(p.remoteCode).success ? [p.remoteCode!] : [],
  );
  const items = ids.length
    ? await tx
        .select({ id: catalogItems.id })
        .from(catalogItems)
        .where(and(eq(catalogItems.tenantId, tenantId), inArray(catalogItems.id, ids)))
    : [];
  const combos = ids.length
    ? await tx
        .select({ id: catalogCombos.id })
        .from(catalogCombos)
        .where(and(eq(catalogCombos.tenantId, tenantId), inArray(catalogCombos.id, ids)))
    : [];
  return order.products.map((product) => {
    const itemId = items.find((i) => i.id === product.remoteCode)?.id ?? null;
    return {
      itemId,
      comboId: itemId ? null : (combos.find((i) => i.id === product.remoteCode)?.id ?? null),
      itemType: "unit" as const,
      quantity: product.quantity,
      nameSnapshot: product.name,
      unitPriceSnapshot: product.unitPrice,
      lineTotal: product.paidPrice,
      imageUrlSnapshot: null,
      note: product.comment || null,
      options: orderOptions(product.selectedToppings ?? []),
    };
  });
}

// Reserve before accepting a direct dispatch. An indirect dispatch has already been
// accepted upstream: always show it, even if a product was removed or ran out locally.
export async function reserveStock(
  tx: TenantTransaction,
  order: Pick<OrderView, "tenantId" | "lines">,
  data: PedidosYaOrder,
  direct: boolean,
) {
  if (data.info.test) return;
  const quantities = new Map<string, number>();
  const add = (id: string, quantity: number) =>
    quantities.set(id, (quantities.get(id) ?? 0) + quantity);
  for (const line of order.lines) {
    if (line.sourceItemId) add(line.sourceItemId, line.quantity);
    if (line.sourceComboId) {
      const [combo] = await tx
        .select({ status: catalogCombos.status })
        .from(catalogCombos)
        .where(
          and(eq(catalogCombos.tenantId, order.tenantId), eq(catalogCombos.id, line.sourceComboId)),
        )
        .for("share");
      const parts = await tx
        .select()
        .from(comboItems)
        .where(
          and(eq(comboItems.tenantId, order.tenantId), eq(comboItems.comboId, line.sourceComboId)),
        );
      if (combo?.status !== "active" || !parts.length) {
        if (direct) throw new OrderConflictError("INSUFFICIENT_STOCK");
        data.info.stockWarning = true;
      }
      for (const part of parts) add(part.itemId, line.quantity * part.quantity);
    }
  }
  for (const id of [...quantities.keys()].sort()) {
    const [item] = await tx
      .select({
        track: catalogItems.trackStock,
        stock: catalogItems.stockQuantity,
        status: catalogItems.status,
      })
      .from(catalogItems)
      .where(and(eq(catalogItems.tenantId, order.tenantId), eq(catalogItems.id, id)))
      .for("update");
    const needed = quantities.get(id)!;
    if (!item || item.status !== "active" || (item.track && item.stock < needed)) {
      if (direct) throw new OrderConflictError("INSUFFICIENT_STOCK");
      data.info.stockWarning = true;
    }
    if (!item?.track || !item.stock) continue;
    const reserved = Math.min(needed, item.stock);
    await tx
      .update(catalogItems)
      .set({
        stockQuantity: item.stock - reserved,
        version: sql`${catalogItems.version} + 1`,
        updatedAt: new Date(),
      })
      .where(and(eq(catalogItems.tenantId, order.tenantId), eq(catalogItems.id, id)));
    data.reserved[id] = reserved;
  }
}

export async function releaseStock(tx: TenantTransaction, tenantId: string, data: PedidosYaOrder) {
  for (const id of Object.keys(data.reserved).sort()) {
    await tx
      .update(catalogItems)
      .set({
        stockQuantity: sql`${catalogItems.stockQuantity} + ${data.reserved[id]}`,
        version: sql`${catalogItems.version} + 1`,
        updatedAt: new Date(),
      })
      .where(and(eq(catalogItems.tenantId, tenantId), eq(catalogItems.id, id)));
  }
  data.reserved = {};
}
