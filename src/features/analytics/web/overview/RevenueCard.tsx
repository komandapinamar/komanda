import { RiArrowRightUpLine } from "@remixicon/react";
import type { OverviewData } from "./shared";
import { RevenuePatternChart } from "../RevenuePatternChart";
import { BackofficeSkeleton } from "@/features/tenancy/web/BackofficeSkeleton";
import { card, cardTitles, EmptyMetric, formatAmount } from "./shared";
import { RangePicker } from "./RangePicker";
import styles from "./RevenueCard.module.css";

export function RevenueCard({
  data,
  range,
  loading,
  error,
  changeRange,
  onOpen,
}: {
  data: OverviewData;
  range: number;
  loading: boolean;
  error: boolean;
  changeRange: (days: number) => void;
  onOpen: () => void;
}) {
  const { financial, revenueTimeline } = data;
  return (
    <article className={`${card} ${styles.revenueCard}`}>
      <header className={styles.header}>
        <h2>
          <button type="button" onClick={onOpen} className={styles.heading} aria-haspopup="dialog">
            <span className={styles.icon} aria-hidden="true"><span /></span>
            {cardTitles.revenue}
            <RiArrowRightUpLine className={styles.detailIcon} size={16} aria-hidden="true" />
          </button>
        </h2>
        <div className={styles.filters}>
          <RangePicker value={range} disabled={loading} onChange={changeRange} />
        </div>
      </header>
      {error && (
        <p role="alert" className="mb-2 text-sm">
          No se pudo actualizar el rango.
        </p>
      )}
      {loading ? (
        <BackofficeSkeleton variant="chart" />
      ) : (
        <div className={styles.body}>
          {revenueTimeline.length ? (
            <RevenuePatternChart
              key={`${data.dateRange.from}/${data.dateRange.to}`}
              rows={revenueTimeline}
              dateRange={data.dateRange}
            />
          ) : (
            <EmptyMetric>Sin ventas en este período.</EmptyMetric>
          )}
          <dl className={styles.metrics}>
            <div className={styles.metric}>
              <dt>Ingresos brutos</dt>
              <dd>{formatAmount(financial.totalRevenue)}</dd>
            </div>
            <div className={styles.metric}>
              <dt>Ticket promedio</dt>
              <dd>{formatAmount(financial.avgOrderValue)}</dd>
            </div>
          </dl>
        </div>
      )}
    </article>
  );
}
