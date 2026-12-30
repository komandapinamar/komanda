"use client";

import {
  RiBarChartLine,
  RiHome5Line,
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
import { MenuQr } from "@/features/catalog/web/MenuQr";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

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
  menuUrl,
  account,
}: {
  items: TenantAdminNavItem[];
  menuUrl: string;
  account: string;
}) {
  const rail = useRef<HTMLElement>(null);
  const [intent, setIntent] = useState<string | null>(null);
  function closeMenus() {
    rail.current?.querySelectorAll("details[open]").forEach(details => details.removeAttribute("open"));
  }
  useEffect(() => {
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !rail.current?.contains(event.target)) closeMenus();
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, []);
  const pathname = usePathname();
  const userName = account.split("@")[0];
  const activeIndex = items.findIndex((item) =>
    (item.activePaths ?? [item.href]).some((path) =>
      item.exact ? pathname === path : matchesCurrentPath(pathname, path),
    ),
  );
  return (
    <div className={styles.track}>
      <aside
        ref={rail}
        className={styles.rail}
        onPointerLeave={event => {
          if (event.pointerType === "mouse" && !event.currentTarget.querySelector(":focus-visible")) closeMenus();
        }}
        onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget)) closeMenus();
        }}
        onKeyDown={(event) => {
          const details = event.currentTarget.querySelector<HTMLDetailsElement>("details[open]");
          if (event.key === "Escape" && details?.open) {
            details.open = false;
            details.querySelector("summary")?.focus();
          }
        }}
      >
        <span className={`${styles.brand} komanda-logo text-base sm:text-xl`} aria-hidden>
          <span>Ko</span>
          <span>Komanda Business</span>
        </span>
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
            // Opt into Next's partial prefetch up to loading.tsx only on intent.
            const frequent = item.exact || /\/(orders|catalog)$/.test(item.href);
            const prepare = () => { if (frequent && !active) setIntent(item.href); };
            const Icon = item.exact
              ? RiHome5Line
              : (icons[item.href.split("/").pop() as keyof typeof icons] ??
                RiBarChartLine);
            return (
              <Link
                key={item.href}
                href={item.href}
                prefetch={intent === item.href && !active ? null : false}
                onMouseEnter={prepare}
                onFocus={prepare}
                title={item.label}
                aria-label={item.label}
                aria-current={active ? "page" : undefined}
                onClick={closeMenus}
                className={styles.link}
              >
                <Icon size={18} aria-hidden />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
        <div className={styles.menuQr}><MenuQr key={menuUrl} menuUrl={menuUrl} /></div>
        <details name="backoffice-rail" className={styles.account}>
          <summary
            className={styles.link}
            aria-label={`Cuenta de ${userName}`}
            title={account}
          >
            <RiUser3Line size={18} aria-hidden />
            <span>{userName}</span>
          </summary>
          <div className={styles.accountPanel}>
            <p
              className="truncate px-3 py-2 text-sm text-white/70"
              title={account}
            >
              {account}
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
