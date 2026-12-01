import Link from "next/link";
import styles from "./DirectoryLanding.module.css";

export function DirectoryHeader({ currentPage }: { currentPage?: "about" } = {}) {
  return (
    <header className={styles.header}>
      <nav className={styles.headerInner} aria-label="Principal">
        <Link
          href="/about"
          aria-current={currentPage === "about" ? "page" : undefined}
          className={`komanda-logo ${styles.navLink} ${styles.navLeft}`}
        >
          About
        </Link>
        <Link href="/" className={`komanda-logo ${styles.logo}`}>
          Komanda
        </Link>
        <Link
          href="/login"
          prefetch={false}
          className={`komanda-logo ${styles.navLink} ${styles.navRight}`}
        >
          Business
        </Link>
      </nav>
    </header>
  );
}
