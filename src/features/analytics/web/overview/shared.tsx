import cardStyles from "@/styles/backoffice-card.module.css";
import { BackofficeLoader } from "@/features/tenancy/web/BackofficeLoader";
import styles from "../Overview.module.css";
import dynamic from "next/dynamic";
import type { DashboardAnalyticsData } from "../analytics-types";
import { RiArrowRightUpLine } from "@remixicon/react";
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
export type CardKey = "revenue" | "demand" | "location" | "peak";
export const cardTitles: Record<CardKey, string> = {
  revenue: "Facturación",
  demand: "Demanda semanal",
  location: "Punto de venta",
  peak: "Hora pico",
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
  | "dateRange"
  | "revenueTimeline"
  | "peakHoursHeatmap"
  | "location"
  | "kitchenDelays"
> & {
  financial: Pick<
    DashboardAnalyticsData["financial"],
    "totalRevenue" | "avgOrderValue"
  >;
};

export const days = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
export function CardHeading({
  section,
  onOpen,
}: {
  section: Exclude<CardKey, "revenue">;
  onOpen: () => void;
}) {
  return (
    <h2 className={title}>
      <button
        type="button"
        onClick={onOpen}
        className={`${styles.cardTrigger} flex items-center gap-2 text-left hover:underline underline-offset-4`}
      >
        {cardTitles[section]}
        <RiArrowRightUpLine size={18} className="shrink-0" aria-hidden />
      </button>
    </h2>
  );
}
