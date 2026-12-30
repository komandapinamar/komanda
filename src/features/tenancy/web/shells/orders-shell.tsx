"use client";

import { lazy } from "react";
import { useTenantPreset } from "@/features/tenancy/web/tenant-preset-context";
import type { AdminDashboardOrder } from "@/types/types";

const AdminOrdersLive = lazy(() => import("@/features/orders/web/AdminOrdersLive"));
const ExpressOrdersLive = lazy(() =>
  import("@/features/orders/web/ExpressOrdersLive").then(({ ExpressOrdersLive }) => ({
    default: ExpressOrdersLive,
  })),
);

export function OrdersShell({
  tenantId,
  initialOrders,
  initialCursor,
}: {
  tenantId: string;
  initialOrders: AdminDashboardOrder[];
  initialCursor: string;
}) {
  const { preset } = useTenantPreset();

  if (preset !== "express_retail" && preset !== "gastronomy") {
    throw new Error(`[OrdersShell] Preset no soportado: ${preset}`);
  }
  const Dashboard = preset === "express_retail" ? ExpressOrdersLive : AdminOrdersLive;
  return (
    <div data-business-tour-area="Seguimiento de pedidos" data-business-tour-description="Consultá los pedidos, el estado del pago y su avance en la operación.">
      <Dashboard key={tenantId} tenantId={tenantId} initialOrders={initialOrders} initialCursor={initialCursor} />
    </div>
  );
}
