"use client";

import {
  RiCloseLine,
  RiArrowRightUpLine,
  RiArrowRightLine,
  RiBookOpenLine,
  RiNotification3Line,
  RiSearch2Line,
} from "@remixicon/react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";

import { BackofficeLoader } from "@/features/tenancy/web/BackofficeLoader";
import { backofficePath } from "@/features/tenancy/web/backoffice-path";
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
      <span aria-current="page" className="font-medium text-white" data-business-tour-heading>
        {section?.label ??
          (pathname.endsWith("/search") ? "Búsqueda" : "Inicio")}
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
  tenantSlug,
  items,
  ordersUrl,
  activationUrl,
  storeSwitcher,
}: {
  tenantId: string;
  tenantSlug: string;
  items: NavItem[];
  ordersUrl?: string;
  activationUrl?: string;
  storeSwitcher: ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [notices, setNotices] = useState<OrderNotice[]>();
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const router = useRouter();
  const toolbar = useRef<HTMLDivElement>(null);
  const searchToggle = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const listId = useId();
  const list = useRef<HTMLUListElement>(null);
  const results = searchBackoffice(items, query);
  const value = query.trim();
  const searchUrl = `${backofficePath(tenantSlug)}/search?${new URLSearchParams({ q: value })}`;
  const suggestions = value
    ? [
        ...results.slice(0, 5),
        { href: searchUrl, label: `Buscar «${value}»`, hint: "Ver todos los resultados" },
      ]
    : results;
  const activeSuggestion = suggestions[activeIndex];

  const openSearch = useCallback(() => {
    toolbar.current
      ?.querySelector<HTMLDetailsElement>("details[open]")
      ?.removeAttribute("open");
    setSearchOpen(true);
    input.current?.focus();
  }, []);

  useEffect(() => {
    if (searchOpen) input.current?.focus();
  }, [searchOpen]);

  useEffect(() => {
    function handleFind(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        !event.ctrlKey ||
        event.altKey ||
        event.shiftKey ||
        event.metaKey ||
        event.key.toLowerCase() !== "f"
      ) {
        return;
      }

      event.preventDefault();
      openSearch();
    }
    window.addEventListener("keydown", handleFind);
    return () => window.removeEventListener("keydown", handleFind);
  }, [openSearch]);

  useEffect(() => {
    if (activeIndex >= 0) {
      list.current?.children[activeIndex]?.scrollIntoView({ block: "nearest" });
    }
  }, [activeIndex]);

  useEffect(() => {
    function dismiss(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !toolbar.current?.contains(event.target)
      ) {
        toolbar.current
          ?.querySelector<HTMLDetailsElement>("details[open]")
          ?.removeAttribute("open");
        closeSearch();
      }
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, []);

  function closeSearch() {
    setSearchOpen(false);
    setQuery("");
    setActiveIndex(-1);
  }

  function openResult(href: string) {
    router.push(href);
    closeSearch();
    searchToggle.current?.focus();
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
        if (searchOpen) {
          closeSearch();
          searchToggle.current?.focus();
          return;
        }
        const open =
          toolbar.current?.querySelector<HTMLDetailsElement>("details[open]");
        if (!open) return;
        open.open = false;
        open.querySelector("summary")?.focus();
      }}
    >
      <div className="toolbar-search-anchor">
        <form
          role="search"
          data-open={searchOpen}
          className="toolbar-inline-search"
          onBlur={(event) => {
            if (searchOpen && !event.currentTarget.contains(event.relatedTarget)) closeSearch();
          }}
          onSubmit={(event) => {
            event.preventDefault();
            if (activeSuggestion) {
              openResult(activeSuggestion.href);
              return;
            }
            if (!value) {
              input.current?.focus();
              return;
            }
            const shortcut = value.toLowerCase().replace(/\s+/g, " ");
            const best =
              results.find((result) => result.label.toLowerCase() === shortcut) ??
              (["mercadopago", "productos"].includes(shortcut)
                ? results[0]
                : undefined);
            openResult(best?.href ?? searchUrl);
          }}
        >
          <button
            ref={searchToggle}
            type={searchOpen ? "submit" : "button"}
            aria-label={
              searchOpen ? "Ejecutar búsqueda" : "Buscar en el backoffice"
            }
            aria-expanded={searchOpen}
            aria-keyshortcuts="Control+F"
            className="grid size-10 shrink-0 place-items-center rounded-full hover:bg-black/5"
            onClick={() => {
              if (!searchOpen) openSearch();
            }}
          >
            <RiSearch2Line size={19} aria-hidden />
          </button>
          <input
            ref={input}
            inert={!searchOpen}
            aria-label="Buscar en el backoffice"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={searchOpen}
            aria-controls={searchOpen ? listId : undefined}
            aria-activedescendant={activeSuggestion ? `${listId}-${activeIndex}` : undefined}
            placeholder="¿Qué necesitás hacer?"
            autoComplete="off"
            type="search"
            className="!border-0 !bg-transparent !p-0 !text-neutral-900 !shadow-none"
            maxLength={120}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(-1);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || suggestions.length === 0) return;
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                setActiveIndex((index) => {
                  if (event.key === "ArrowDown") return (index + 1) % suggestions.length;
                  return index <= 0 ? suggestions.length - 1 : index - 1;
                });
              }
            }}
          />
          <button
            type="button"
            inert={!searchOpen}
            aria-label="Cerrar búsqueda"
            className="toolbar-search-close grid shrink-0 place-items-center rounded-full hover:bg-black/5"
            onClick={() => {
              closeSearch();
              searchToggle.current?.focus();
            }}
          >
            <RiCloseLine size={17} aria-hidden />
          </button>
        </form>

        {searchOpen && (
          <div className="toolbar-search-suggestions">
            {!value && <p className="px-3 py-2 text-xs font-semibold text-white/65">Qué podés buscar</p>}
            <ul ref={list} id={listId} role="listbox" aria-label="Sugerencias de búsqueda">
              {suggestions.map(({ href, label, hint }, index) => (
                <li
                  key={href}
                  id={`${listId}-${index}`}
                  role="option"
                  aria-selected={activeIndex === index}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => openResult(href)}
                >
                  <span className="min-w-0 break-words">
                    <span className="block font-medium">{label}</span>
                    {hint && <span className="block text-xs text-white/65">{hint}</span>}
                  </span>
                  <RiArrowRightUpLine size={16} className="shrink-0 text-white/65" aria-hidden />
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      <div
        className="toolbar-shop-wrapper min-w-0"
        onToggle={(event) => {
          if (event.target instanceof HTMLDetailsElement && event.target.open)
            closeSearch();
        }}
      >
        {storeSwitcher}
      </div>
      {activationUrl && (
        <Link href={activationUrl} className="toolbar-activation-shortcut" aria-label="Publicá tu primer producto">
          <span>Publicá tu primer producto</span>
          <RiArrowRightLine size={16} aria-hidden />
        </Link>
      )}
      <details
        name="backoffice-toolbar"
        className="toolbar-menu toolbar-notification-menu"
        onToggle={(event) => {
          if (event.currentTarget.open) {
            closeSearch();
            void loadNotices();
          }
        }}
      >
        <summary
          className={iconButton}
          aria-label={activationUrl ? "Notificaciones, publicación pendiente" : "Notificaciones"}
          title="Notificaciones"
        >
          <RiNotification3Line size={19} aria-hidden />
          {activationUrl && <span className="toolbar-notification-dot" aria-hidden />}
        </summary>
        <div
          className={`toolbar-popover toolbar-notifications top-full ${panel}`}
        >
          <p className="mb-2 font-semibold">Notificaciones</p>
          {activationUrl && (
            <Link
              href={activationUrl}
              className="toolbar-activation-notice"
              onClick={(event) => event.currentTarget.closest("details")?.removeAttribute("open")}
            >
              <span className="toolbar-activation-icon"><RiBookOpenLine size={18} aria-hidden /></span>
              <span><strong>Publicá tu primer producto</strong><small>Esto activa tu negocio.</small></span>
              <RiArrowRightLine className="toolbar-activation-arrow" size={18} aria-hidden />
            </Link>
          )}
          <div aria-live="polite" className="text-sm text-white/75">
            {loading ? (
              <BackofficeLoader variant="compact" />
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
            ) : ordersUrl || !activationUrl ? (
              <p>
                {ordersUrl
                  ? "No hay pedidos en cocina."
                  : "No hay notificaciones disponibles."}
              </p>
            ) : null}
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
