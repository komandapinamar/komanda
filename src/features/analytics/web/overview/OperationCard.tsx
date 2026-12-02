import cardStyles from "@/styles/backoffice-card.module.css";
import { RiAlarmWarningFill } from "@remixicon/react";
import styles from "../Overview.module.css";
export function OperationCard({ queue }: { queue: number | undefined }) {
  return (
    <article
      className={`${styles.operation} ${cardStyles.surface} bg-[#333133] text-white`}
    >
      <span className={styles.operationIcon}>
        <RiAlarmWarningFill size={22} aria-hidden />
      </span>
      <div>
        <h2 className="font-semibold">Operación</h2>
        <p className="text-sm text-white/75">
          {queue === undefined
            ? "Sin datos de cocina"
            : queue + " pedidos en cocina"}
        </p>
      </div>
    </article>
  );
}
