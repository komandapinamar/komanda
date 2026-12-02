import type { ReactNode } from "react";
import styles from "./DashboardViewport.module.css";

export function DashboardViewport({ children, compact = false }: { children: ReactNode; compact?: boolean }) {
  return <main data-dashboard-viewport className={styles.frame}><div className={styles.canvas} data-compact={compact}>{children}</div></main>;
}
