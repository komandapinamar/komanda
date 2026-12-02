import { WeeklyDemandChart } from "../WeeklyDemandChart";
import { BackofficeSkeleton } from "@/features/tenancy/web/BackofficeSkeleton";
import { card, CardHeading, days, EmptyMetric } from "./shared";
import styles from "../Overview.module.css";
export function DemandCard({
  counts,
  range,
  loading,
  onOpen,
}: {
  counts: number[];
  range: number;
  loading: boolean;
  onOpen: () => void;
}) {
  const peak = Math.max(1, ...counts);
  const hasDemand = counts.some((count) => count > 0);
  const demandData = days.map((day, index) => ({ day, orders: counts[index] }));
  return (
    <article className={card + " flex flex-col bg-[#8681ff] text-white"}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <CardHeading section="demand" onOpen={onOpen} />
        <span className={styles.period}>{range} días</span>
      </div>
      {loading ? (
        <BackofficeSkeleton variant="chart" />
      ) : hasDemand ? (
        <>
          <div className={styles.demandDays}>
            {days.map((day, i) => (
              <div key={day} className={styles.demandDay}>
                {day}
                <strong
                  data-peak={counts[i] > 0 && counts[i] === peak}
                  className={styles.demandBadge}
                  data-empty={counts[i] === 0}
                  title={`${counts[i]} pedidos`}
                >
                  {Math.round((counts[i] / peak) * 100)}%
                </strong>
              </div>
            ))}
          </div>
          <WeeklyDemandChart data={demandData} />
          <p className={styles.legend}>
            <span /> Pedidos respecto del día pico
          </p>
        </>
      ) : (
        <EmptyMetric>Sin pedidos en este período.</EmptyMetric>
      )}
    </article>
  );
}
