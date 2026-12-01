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
}: {
  tenantId: string;
  initialOrders: AdminDashboardOrder[];
}) {
  const { preset } = useTenantPreset();

  if (preset === "express_retail") {
    return <ExpressOrdersLive tenantId={tenantId} initialOrders={initialOrders} />;
  }

  if (preset === "gastronomy") {
    return <AdminOrdersLive tenantId={tenantId} initialOrders={initialOrders} />;
  }

  throw new Error(`[OrdersShell] Preset no soportado: ${preset}`);
}
