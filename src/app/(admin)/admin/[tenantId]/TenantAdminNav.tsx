"use client";

import {
  RiBarChartLine,
  RiShoppingBagLine,
  RiBookOpenLine,
  RiSettingsLine,
  RiPriceTag3Line,
  RiTeamLine,
} from "@remixicon/react";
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
  return (
    <aside
      className={`sticky top-0 z-40 h-dvh shrink-0 border-r border-white/10 p-2 sm:p-3 ${open ? "w-52 bg-neutral-900 max-sm:fixed max-sm:left-0" : "w-14 sm:w-16"}`}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-label={open ? "Contraer menú" : "Expandir menú"}
        onClick={() => setOpen(!open)}
        className="mb-5 grid size-10 place-items-center rounded-full bg-[#c9d8cc] font-bold text-black"
      >
        Ko
      </button>
      {open && <div className="mb-4">{switchBusiness}</div>}
      <nav aria-label="Navegación principal" className="grid gap-2">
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
              onClick={() => setOpen(false)}
              className={`flex min-h-10 items-center gap-3 rounded-xl px-2.5 ${active ? "bg-[#bceff6] text-black" : "text-white hover:bg-white/10"}`}
            >
              <Icon size={19} />
              {open && item.label}
            </Link>
          );
        })}
      </nav>
    </aside>
  );
}
