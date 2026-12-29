import type { OverviewData } from "./shared";
import { RevenuePatternChart } from "../RevenuePatternChart";
import { BackofficeLoader } from "@/features/tenancy/web/BackofficeLoader";
import { card, cardTitles, EmptyMetric, formatAmount } from "./shared";
import { RangePicker } from "./RangePicker";
import { MetricInfo } from "./MetricInfo";
import styles from "./RevenueCard.module.css";

export function RevenueCard({
  data,
  range,
  loading,
  error,
  changeRange,
}: {
  data: OverviewData;
  range: number;
  loading: boolean;
  error: boolean;
  changeRange: (days: number) => void;
}) {
  const { financial, revenueTimeline } = data;
  return (
    <article tabIndex={0} className={`${card} ${styles.revenueCard}`} data-business-tour-area="Facturación" data-business-tour-description="Revisá los ingresos y el ticket promedio. El selector cambia el período del resumen.">
      <header className={styles.header}>
        <div className={styles.heading}>
          <h2 className="flex items-center gap-2">
            <span className={styles.icon} aria-hidden="true"><span /></span>
            {cardTitles.revenue}
          </h2>
          <MetricInfo section="revenue" showInvoices={financial.issuedInvoicesCount !== undefined} />
        </div>
        <div className={styles.filters}>
          <RangePicker value={range} disabled={loading} onChange={changeRange} />
        </div>
      </header>
      {data.analyticsPaused && (
        <p role="status" className="mb-2 text-sm">Analíticas pausadas.</p>
      )}
      {error && (
        <p role="alert" className="mb-2 text-sm">
          No se pudo actualizar el rango.
        </p>
      )}
      {loading ? (
        <BackofficeLoader variant="card" />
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
            {financial.issuedInvoicesCount !== undefined && (
              <div className={`${styles.metric} ${styles.invoices}`}>
                <dt>Facturas emitidas</dt>
                <dd>{financial.issuedInvoicesCount.toLocaleString("es-AR")}</dd>
              </div>
            )}
          </dl>
        </div>
      )}
    </article>
  );
}
