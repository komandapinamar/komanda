"use client";

import {
  RiBarChartLine,
  RiHome5Line,
  RiMenuFoldLine,
  RiMenuUnfoldLine,
  RiUser3Line,
  RiLogoutBoxRLine,
  RiShoppingBagLine,
  RiBookOpenLine,
  RiSettingsLine,
  RiPriceTag3Line,
  RiTeamLine,
} from "@remixicon/react";
import { logoutAdmin } from "@/features/identity/web/logout.action";
import styles from "./TenantAdminNav.module.css";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

export type TenantAdminNavItem = {
  href: string;
  label: string;
  exact?: boolean;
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
  email,
}: {
  items: TenantAdminNavItem[];
  email: string;
}) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const userName = email.split("@")[0];
  const activeIndex = items.findIndex((item) =>
    (item.activePaths ?? [item.href]).some((path) =>
      item.exact ? pathname === path : matchesCurrentPath(pathname, path),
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
          aria-controls="tenant-navigation"
          className={styles.toggle}
        >
          {open ? (
            <RiMenuFoldLine size={20} aria-hidden />
          ) : (
            <RiMenuUnfoldLine size={20} aria-hidden />
          )}
        </button>
        <nav
          id="tenant-navigation"
          aria-label="Navegación principal"
          className={styles.nav}
        >
          {activeIndex >= 0 && (
            <span
              aria-hidden
              className={styles.highlight}
              style={{ transform: `translateY(${activeIndex * 48}px)` }}
            />
          )}
          {items.map((item) => {
            const active = (item.activePaths ?? [item.href]).some((path) =>
              item.exact
                ? pathname === path
                : matchesCurrentPath(pathname, path),
            );
            const Icon = item.exact
              ? RiHome5Line
              : (icons[item.href.split("/").pop() as keyof typeof icons] ??
                RiBarChartLine);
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
                <Icon size={18} aria-hidden />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
        <details className={styles.account}>
          <summary
            className={styles.link}
            aria-label={`Cuenta de ${userName}`}
            title={email}
          >
            <RiUser3Line size={18} aria-hidden />
            <span>{userName}</span>
          </summary>
          <div className={styles.accountPanel}>
            <p
              className="truncate px-3 py-2 text-sm text-white/70"
              title={email}
            >
              {email}
            </p>
            <form action={logoutAdmin}>
              <button
                className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-white/10"
                type="submit"
              >
                <RiLogoutBoxRLine size={16} aria-hidden /> Cerrar sesión
              </button>
            </form>
          </div>
        </details>
      </aside>
    </div>
  );
}
