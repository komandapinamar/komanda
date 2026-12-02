"use client";

import { useRef, useState } from "react";
import { fetchDashboardAnalytics } from "./analytics-http";
import styles from "./Overview.module.css";
import { BackofficeChatPreview } from "./BackofficeChatPreview";
import { RevenueCard } from "./overview/RevenueCard";
import { OperationCard } from "./overview/OperationCard";
import { DemandCard } from "./overview/DemandCard";
import { LocationCard } from "./overview/LocationCard";
import { PeakCard } from "./overview/PeakCard";
import { OverviewDetail } from "./overview/OverviewDetail";
import { type OverviewData, type CardKey, days } from "./overview/shared";
export default function Overview({
  data: initialData,
  tenantId,
}: {
  data: OverviewData;
  tenantId: string;
}) {
  const [data, setData] = useState(initialData);
  const [range, setRange] = useState(7);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const [detail, setDetail] = useState<CardKey>("revenue");

  async function changeRange(days: number) {
    setLoading(true);
    setError(false);
    const to = new Date();
    const from = new Date(to.getTime() - days * 86_400_000);
    try {
      const next = await fetchDashboardAnalytics({
        tenantId,
        from: from.toISOString(),
        to: to.toISOString(),
        granularity: "day",
      });
      setData(next);
      setRange(days);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  function openDetail(key: CardKey) {
    setDetail(key);
    dialog.current?.showModal();
  }

  const { peakHoursHeatmap } = data;
  const counts = days.map(
    (_, index) =>
      peakHoursHeatmap?.cells
        .filter((cell) => cell.dayOfWeek === index)
        .reduce((total, cell) => total + cell.orderCount, 0) ?? 0,
  );
  const hasDemand = counts.some((count) => count > 0);
  const hour = hasDemand ? peakHoursHeatmap?.busiestHour : null;
  const queue = data.kitchenDelays?.pendingOrders.length;
  return (
    <section
      aria-busy={loading}
      aria-label="Resumen del negocio"
      className={`${styles.board} grid gap-4 text-[#201f21]`}
    >
      <RevenueCard
        data={data}
        range={range}
        loading={loading}
        error={error}
        changeRange={changeRange}
        onOpen={() => openDetail("revenue")}
      />
      <div className="grid gap-4">
        <OperationCard queue={queue} />
        <DemandCard
          counts={counts}
          range={range}
          loading={loading}
          onOpen={() => openDetail("demand")}
        />
      </div>
      <div className={`${styles.locationAndPeak} grid gap-4`}>
        <LocationCard
          location={data.location}
          onOpen={() => openDetail("location")}
        />
        <PeakCard
          hour={hour}
          loading={loading}
          onOpen={() => openDetail("peak")}
        />
      </div>
      <BackofficeChatPreview />
      <OverviewDetail
        dialog={dialog}
        detail={detail}
        data={data}
        range={range}
        counts={counts}
        hour={hour}
      />
    </section>
  );
}
