import Link from "next/link";
import styles from "./DirectoryLanding.module.css";

export function DirectoryHeader() {
  return (
    <header className={styles.header}>
      <nav className={styles.headerInner} aria-label="Principal">
        <Link href="/" className={`komanda-logo ${styles.logo}`}>Komanda</Link>
      </nav>
    </header>
  );
}
