import type { OverviewData } from "./shared";
import { RevenuePatternChart } from "../RevenuePatternChart";
import cardStyles from "@/styles/backoffice-card.module.css";
import { BackofficeSkeleton } from "@/features/tenancy/web/BackofficeSkeleton";
import { card, CardHeading, EmptyMetric, formatAmount } from "./shared";
import { RangePicker } from "./RangePicker";
import styles from "../Overview.module.css";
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
    <article
      className={`${card} ${styles.revenueCard} flex flex-col bg-[#ff705e]`}
    >
      <header className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <CardHeading section="revenue" onOpen={onOpen} />
        <RangePicker value={range} disabled={loading} onChange={changeRange} />
      </header>
      {error && (
        <p role="alert" className="mb-2 text-sm">
          No se pudo actualizar el rango.
        </p>
      )}
      {loading ? (
        <BackofficeSkeleton variant="chart" />
      ) : (
        <div
          className={`${styles.revenueBars} grid flex-1 gap-4 border-t border-[#633029] pt-4`}
        >
          {revenueTimeline.length ? (
            <RevenuePatternChart
              rows={revenueTimeline}
              granularity={data.dateRange.granularity}
            />
          ) : (
            <EmptyMetric>Sin ventas en este período.</EmptyMetric>
          )}
          <div className="grid gap-12">
            {[
              ["Ingresos", financial.totalRevenue],
              ["Ticket promedio", financial.avgOrderValue],
            ].map(([label, value]) => (
              <div
                key={label}
                className={`${cardStyles.compact} flex flex-col justify-center bg-white/25 p-4`}
              >
                <p>{label}</p>
                <strong className="block text-start underline my-4 text-4xl [overflow-wrap:anywhere]">
                  {formatAmount(value)}
                </strong>
              </div>
            ))}
          </div>
        </div>
      )}
    </article>
  );
}
