import { WeeklyDemandChart } from "../WeeklyDemandChart";
import { BackofficeLoader } from "@/features/tenancy/web/BackofficeLoader";
import { card, cardTitles, title, days, EmptyMetric } from "./shared";
import { MetricInfo } from "./MetricInfo";
import styles from "../Overview.module.css";
export function DemandCard({
  counts,
  range,
  loading,
}: {
  counts: number[];
  range: number;
  loading: boolean;
}) {
  const peak = Math.max(1, ...counts);
  const hasDemand = counts.some((count) => count > 0);
  const demandData = days.map((day, index) => ({ day, orders: counts[index] }));
  return (
    <article tabIndex={0} className={card + " flex flex-col bg-[#8681ff] text-white"} data-business-tour-area="Demanda semanal" data-business-tour-description="Compará los pedidos de cada día con el de mayor demanda.">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2"><h2 className={title}>{cardTitles.demand}</h2><MetricInfo section="demand" /></div>
        <span className={styles.period}>{range} días</span>
      </div>
      {loading ? (
        <BackofficeLoader variant="card" />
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
