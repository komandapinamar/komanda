import cardStyles from "@/styles/backoffice-card.module.css";
import { BackofficeLoader } from "@/features/tenancy/web/BackofficeLoader";
import styles from "../Overview.module.css";
import dynamic from "next/dynamic";
import type { DashboardAnalyticsData } from "../analytics-types";
export const Map = dynamic(
  () =>
    import("@/features/location/web/LocationMap").then(
      (module) => module.LocationMap,
    ),
  { ssr: false, loading: () => <BackofficeLoader variant="map" label="Cargando mapa" /> },
);
const ars = new Intl.NumberFormat("es-AR", {
  style: "currency",
  currency: "ARS",
  maximumFractionDigits: 0,
});
export const card = `relative min-w-0 p-5 sm:p-6 ${cardStyles.surface}`;
export const title = "text-2xl font-semibold tracking-tight xl:text-3xl";
export const ranges = [
  { days: 7, label: "Últimos 7 días" },
  { days: 14, label: "Últimos 14 días" },
  { days: 30, label: "Últimos 30 días" },
  { days: 90, label: "Últimos 90 días" },
];
export type CardKey = "revenue" | "demand" | "location" | "peak" | "operation";
export const cardTitles: Record<CardKey, string> = {
  revenue: "Facturación",
  demand: "Demanda semanal",
  location: "Punto de venta",
  peak: "Hora pico",
  operation: "Operación",
};
export const formatAmount = (amount: string) => ars.format(Number(amount));

export function EmptyMetric({ children }: { children: string }) {
  return (
    <p className={styles.emptyMetric}>
      <span>{children}</span>
    </p>
  );
}

export type OverviewData = Pick<
  DashboardAnalyticsData,
  | "analyticsPaused"
  | "dateRange"
  | "revenueTimeline"
  | "location"
> & {
  pendingCount: number;
  weekdayOrders: number[];
  busiestHour: number | null;
  financial: Pick<
    DashboardAnalyticsData["financial"],
    "totalRevenue" | "avgOrderValue" | "issuedInvoicesCount"
  >;
};

export const days = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
