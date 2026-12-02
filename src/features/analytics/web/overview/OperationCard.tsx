import cardStyles from "@/styles/backoffice-card.module.css";
import { RiAlarmWarningFill } from "@remixicon/react";
import styles from "../Overview.module.css";
import { MetricInfo } from "./MetricInfo";
export function OperationCard({ queue }: { queue: number | undefined }) {
  return (
    <article
      tabIndex={0}
      className={`${styles.operation} ${cardStyles.surface} bg-[#333133] text-white`}
      data-business-tour-area="Operación" data-business-tour-description="Controlá cuántos pedidos están pendientes en cocina."
    >
      <span className={styles.operationIcon}>
        <RiAlarmWarningFill size={22} aria-hidden />
      </span>
      <div>
        <div className="flex items-center gap-2"><h2 className="font-semibold">Operación</h2><MetricInfo section="operation" /></div>
        <p className="text-sm text-white/75">
          {queue === undefined
            ? "Sin datos de cocina"
            : queue + " pedidos en cocina"}
        </p>
      </div>
    </article>
  );
}
