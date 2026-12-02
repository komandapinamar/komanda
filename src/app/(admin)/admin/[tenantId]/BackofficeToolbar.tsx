"use client";

import { RiNotification3Line, RiSearch2Line } from "@remixicon/react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { BackofficeSkeleton } from "@/features/tenancy/web/BackofficeSkeleton";
import { searchBackoffice } from "@/features/tenancy/web/backoffice-search";
import "./backoffice-toolbar.css";

type NavItem = {
  href: string;
  label: string;
  exact?: boolean;
  activePaths?: readonly string[];
};

export function BackofficeBreadcrumb({ items }: { items: NavItem[] }) {
  const pathname = usePathname();
  const section = items.find((item) =>
    (item.activePaths ?? [item.href]).some(
      (path) =>
        pathname === path || (!item.exact && pathname.startsWith(path + "/")),
    ),
  );
  const home = items[0]?.href;
  return (
    <nav
      aria-label="Ubicación en el backoffice"
      className="flex items-center gap-2 text-sm"
    >
      <Link
        href={home ?? "/admin/select-business"}
        className="text-white/60 hover:text-white"
      >
        Backoffice
      </Link>
      <span aria-hidden className="text-white/40">
        /
      </span>
      <span aria-current="page" className="font-medium text-white">
        {section?.label ?? "Inicio"}
      </span>
    </nav>
  );
}

type OrderNotice = {
  id: string;
  purchaseNumber: string | number;
  fulfillmentStatus: string;
};
const iconButton =
  "grid size-10 shrink-0 cursor-pointer list-none place-items-center rounded-full bg-white text-neutral-900 hover:bg-neutral-200 [&::-webkit-details-marker]:hidden";
const panel =
  "absolute right-0 z-30 mt-2 w-64 max-w-[calc(100vw-5rem)] rounded-2xl border border-white/10 bg-[#262729] p-3 text-white shadow-xl";

export function BackofficeToolbar({
  tenantId,
  items,
  ordersUrl,
  storeSwitcher,
}: {
  tenantId: string;
  items: NavItem[];
  ordersUrl?: string;
  storeSwitcher: ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [notices, setNotices] = useState<OrderNotice[]>();
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const router = useRouter();
  const toolbar = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLDetailsElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const results = searchBackoffice(items, query);

  useEffect(() => {
    if (searchOpen) input.current?.focus();
  }, [searchOpen]);

  useEffect(() => {
    function dismiss(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !toolbar.current?.contains(event.target)
      ) {
        toolbar.current
          ?.querySelector<HTMLDetailsElement>("details[open]")
          ?.removeAttribute("open");
      }
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, []);

  function closeSearch() {
    if (search.current) search.current.open = false;
    setQuery("");
  }

  async function loadNotices() {
    if (!ordersUrl || loading) return;
    setLoading(true);
    setFailed(false);
    try {
      const response = await fetch(
        `/api/v1/tenants/${encodeURIComponent(tenantId)}/orders?scope=kitchen`,
        { cache: "no-store" },
      );
      if (!response.ok) throw new Error("Could not load order notifications");
      const payload: { data: OrderNotice[] } = await response.json();
      setNotices(payload.data.slice(0, 5));
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      ref={toolbar}
      className="relative flex min-w-0 items-center gap-1.5 sm:gap-2"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        const open =
          toolbar.current?.querySelector<HTMLDetailsElement>("details[open]");
        if (!open) return;
        open.open = false;
        open.querySelector("summary")?.focus();
      }}
    >
      <details
        ref={search}
        name="backoffice-toolbar"
        className="toolbar-menu toolbar-search"
        onToggle={(event) => setSearchOpen(event.currentTarget.open)}
      >
        <summary
          className={iconButton}
          aria-label="Buscar en el backoffice"
          title="Buscar en el backoffice"
        >
          <RiSearch2Line size={19} aria-hidden />
        </summary>
        <div
          className={`toolbar-popover toolbar-search-results top-full ${panel}`}
        >
          <form
            inert={!searchOpen}
            className="toolbar-input mb-2"
            data-open={searchOpen}
            onSubmit={(event) => {
              event.preventDefault();
              if (results[0]) {
                router.push(results[0].href);
                closeSearch();
              }
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                search.current?.querySelector("a")?.focus();
              }
            }}
          >
            <input
              ref={input}
              aria-label="Buscar en el backoffice"
              placeholder="¿Qué necesitás hacer?"
              autoComplete="off"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="h-10 w-full rounded-full px-3 text-base"
            />
          </form>
          <ul>
            {results.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className="block rounded-lg px-3 py-2 text-sm hover:bg-white/10"
                  onClick={closeSearch}
                >
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
          {results.length === 0 && (
            <p className="py-2 text-sm text-white/70">Sin coincidencias.</p>
          )}
        </div>
      </details>

      {storeSwitcher}
      <details
        name="backoffice-toolbar"
        className="toolbar-menu"
        onToggle={(event) => {
          if (event.currentTarget.open) void loadNotices();
        }}
      >
        <summary
          className={iconButton}
          aria-label="Notificaciones"
          title="Notificaciones"
        >
          <RiNotification3Line size={19} aria-hidden />
        </summary>
        <div
          className={`toolbar-popover toolbar-notifications top-full ${panel}`}
        >
          <p className="mb-2 font-semibold">Notificaciones</p>
          <div aria-live="polite" className="text-sm text-white/75">
            {loading ? (
              <BackofficeSkeleton variant="list" />
            ) : failed ? (
              <p>No se pudieron cargar las notificaciones.</p>
            ) : notices?.length ? (
              <ul className="space-y-2">
                {notices.map((order) => (
                  <li key={order.id}>
                    Pedido #{order.purchaseNumber} ·{" "}
                    {order.fulfillmentStatus === "preparing"
                      ? "En preparación"
                      : "Pendiente de preparar"}
                  </li>
                ))}
              </ul>
            ) : (
              <p>
                {ordersUrl
                  ? "No hay pedidos en cocina."
                  : "No hay notificaciones disponibles."}
              </p>
            )}
          </div>
          {ordersUrl && (
            <Link
              href={ordersUrl}
              className="mt-3 inline-block text-sm text-accent-300"
              onClick={(event) =>
                event.currentTarget.closest("details")?.removeAttribute("open")
              }
            >
              Ver pedidos
            </Link>
          )}
        </div>
      </details>
    </div>
  );
}
