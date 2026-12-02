"use client";

import { RiNotification3Line, RiSearch2Line } from "@remixicon/react";
import Link from "next/link";
import { useState, type ReactNode } from "react";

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
  items: { href: string; label: string }[];
  ordersUrl?: string;
  storeSwitcher: ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [notices, setNotices] = useState<OrderNotice[]>();
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const normalize = (text: string) =>
    text
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .toLowerCase();
  const results = items.filter((item) =>
    normalize(item.label).includes(normalize(query.trim())),
  );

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
    <div className="relative flex min-w-0 items-center gap-1.5 sm:gap-2">
      <details name="backoffice-toolbar">
        <summary
          className={iconButton}
          aria-label="Buscar en el backoffice"
          title="Buscar en el backoffice"
        >
          <RiSearch2Line size={19} aria-hidden />
        </summary>
        <div className={`top-full ${panel}`}>
          <label
            htmlFor="backoffice-search"
            className="mb-2 block text-sm font-medium"
          >
            Buscar secciones
          </label>
          <input
            id="backoffice-search"
            placeholder="Ej. Catálogo"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="mb-2 w-full px-3 py-2 text-sm"
          />
          <ul>
            {results.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className="block rounded-lg px-3 py-2 text-sm hover:bg-white/10"
                  onClick={(event) => {
                    event.currentTarget
                      .closest("details")
                      ?.removeAttribute("open");
                    setQuery("");
                  }}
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
        <div className={`top-full ${panel}`}>
          <p className="mb-2 font-semibold">Notificaciones</p>
          <div aria-live="polite" className="text-sm text-white/75">
            {loading ? (
              <p>Cargando pedidos…</p>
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
