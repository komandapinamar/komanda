"use client";

import {
  RiBarChartLine,
  RiShoppingBagLine,
  RiBookOpenLine,
  RiSettingsLine,
  RiPriceTag3Line,
  RiTeamLine,
} from "@remixicon/react";
import styles from "./TenantAdminNav.module.css";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";

export type TenantAdminNavItem = {
  href: string;
  label: string;
  activePaths?: readonly string[];
};

function matchesCurrentPath(pathname: string | null, href: string) {
  if (!pathname) return false;
  return pathname === href || pathname.startsWith(`${href}/`);
}

const icons = {
  analytics: RiBarChartLine,
  orders: RiShoppingBagLine,
  catalog: RiBookOpenLine,
  settings: RiSettingsLine,
  discounts: RiPriceTag3Line,
  members: RiTeamLine,
};

export function TenantAdminNav({
  items,
  switchBusiness,
}: {
  items: TenantAdminNavItem[];
  switchBusiness: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const activeIndex = items.findIndex((item) =>
    (item.activePaths ?? [item.href]).some((path) =>
      matchesCurrentPath(pathname, path),
    ),
  );
  return (
    <div className={styles.track} data-open={open}>
      <aside
        className={styles.rail}
        onKeyDown={(event) => {
          if (event.key === "Escape") setOpen(false);
        }}
      >
        <button
          type="button"
          aria-expanded={open}
          aria-label={open ? "Contraer menú" : "Expandir menú"}
          onClick={() => setOpen(!open)}
          className={`komanda-logo ${styles.brand}`}
        >
          Business
        </button>
        <div className={styles.store} inert={!open}>
          <div>{switchBusiness}</div>
        </div>
        <nav aria-label="Navegación principal" className={styles.nav}>
          {activeIndex >= 0 && (
            <span
              aria-hidden
              className={styles.highlight}
              style={{ transform: `translateY(${activeIndex * 48}px)` }}
            />
          )}
          {items.map((item) => {
            const active = (item.activePaths ?? [item.href]).some((path) =>
              matchesCurrentPath(pathname, path),
            );
            const Icon =
              icons[item.href.split("/").pop() as keyof typeof icons] ??
              RiBarChartLine;
            return (
              <Link
                key={item.href}
                href={item.href}
                prefetch={false}
                title={item.label}
                aria-label={item.label}
                aria-current={active ? "page" : undefined}
                onClick={() => {
                  if (window.matchMedia("(max-width: 639px)").matches)
                    setOpen(false);
                }}
                className={styles.link}
              >
                <Icon size={19} />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </aside>
    </div>
  );
}
