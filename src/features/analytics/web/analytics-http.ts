import type { DashboardAnalyticsData } from "./analytics-types";

type AnalyticsRequest = {
  tenantId: string;
  from?: string;
  to?: string;
  granularity?: "hour" | "day" | "week" | "month";
  categoryId?: string;
  source?: "all" | "mercadopago_webhook" | "admin_direct";
};

export function fetchDashboardAnalytics(input: AnalyticsRequest): Promise<DashboardAnalyticsData> {
  return fetchAnalytics(input);
}

export function fetchOverviewAnalytics(input: AnalyticsRequest): Promise<import("./overview/shared").OverviewData> {
  return fetchAnalytics(input, "overview");
}

async function fetchAnalytics(input: AnalyticsRequest, view?: "overview") {
  const params = new URLSearchParams();
  if (view) params.set("view", view);
  if (input.from) params.set("from", input.from);
  if (input.to) params.set("to", input.to);
  if (input.granularity) params.set("granularity", input.granularity);
  if (input.categoryId) params.set("categoryId", input.categoryId);
  if (input.source && input.source !== "all") params.set("source", input.source);

  const response = await fetch(
    `/api/v1/tenants/${encodeURIComponent(input.tenantId)}/analytics?${params.toString()}`,
    {
      headers: { Accept: "application/json" },
      cache: "no-store",
    },
  );

  if (!response.ok) {
    throw new Error(`Failed to load analytics: ${response.statusText}`);
  }

  return response.json();
}

export async function updateAnalyticsPause(tenantId: string, paused: boolean): Promise<boolean> {
  const response = await fetch(`/api/v1/tenants/${encodeURIComponent(tenantId)}/analytics`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ paused }),
  });
  if (!response.ok) throw new Error("No se pudo actualizar la medición.");
  const result = await response.json();
  if (typeof result.analyticsPaused !== "boolean") throw new Error("Respuesta inválida.");
  return result.analyticsPaused;
}
