import { useEffect } from "react";
import styles from "./CatalogSnackbar.module.css";

export function CatalogSnackbar({ message, pending, dismiss }: { message: string | null; pending: boolean; dismiss: () => void }) {
  useEffect(() => {
    if (!message || pending) return;
    const timer = setTimeout(dismiss, 5500);
    return () => clearTimeout(timer);
  }, [message, pending, dismiss]);
  if (!message && !pending) return null;
  return <div className={styles.snack} role="status">
    {pending && <span className={styles.spinner} aria-hidden />}
    <span>{pending ? "Guardando cambios…" : message}</span>
    {!pending && <button aria-label="Cerrar aviso" onClick={dismiss}>×</button>}
  </div>;
}
