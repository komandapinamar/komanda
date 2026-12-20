"use client";

import { useEffect, useState } from "react";
import type { TenantSettingsView } from "@/features/tenancy/web/TenantSettingsPanel";
import { pedidosYaPrice, type MenuProduct } from "@/features/tenancy/domain/pedidosya";
import type { CatalogStatus, ChannelView } from "../domain/types";

const catalogLabels: Record<CatalogStatus, string> = {
  queued: "Carta en cola",
  submitting: "Enviando carta",
  submitted: "Carta enviada, pendiente de confirmación",
  in_progress: "PedidosYa está procesando la carta",
  done: "Carta publicada",
  done_with_errors: "PedidosYa informó errores en la carta",
  failed: "No se pudo publicar la carta",
  empty: "No se envió la carta porque está vacía. Revisá la carta anterior en PedidosYa.",
};
const availabilityLabels = {
  queued: "Cambio de disponibilidad en cola",
  updating: "Cambiando disponibilidad",
  open: "Local abierto en PedidosYa",
  closed: "Local cerrado en PedidosYa",
  failed: "El cambio de disponibilidad falló. Revisá el local en PedidosYa.",
};

function downloadMenu(products: MenuProduct[], markup: number) {
  const menu = products.map((product) => ({
    ...product,
    price: pedidosYaPrice(product.price, markup),
  }));
  const file = new Blob([JSON.stringify(menu, null, 2)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = "carta-pedidosya.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export function PedidosYaSettings({
  settings,
  products,
  enabled,
  markup,
  onEnabled,
  onMarkup,
}: {
  settings: TenantSettingsView;
  products: MenuProduct[];
  enabled: boolean;
  markup: number;
  onEnabled: (enabled: boolean) => void;
  onMarkup: (markup: number) => void;
}) {
  const [channel, setChannel] = useState(settings.pedidosYaChannel);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const path = "/api/v1/tenants/" + settings.tenantId;
  const saved = enabled === settings.pedidosYaEnabled && markup === settings.pedidosYaMarkup;
  const waiting =
    channel &&
    (["queued", "submitting", "submitted", "in_progress"].includes(channel.catalogStatus ?? "") ||
      ["queued", "updating"].includes(channel.storeStatus ?? ""));

  useEffect(() => {
    if (!waiting) return;
    const controller = new AbortController();
    const timer = setInterval(async () => {
      try {
        const response = await fetch(path + "/settings", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (response.ok) {
          const result = (await response.json()) as TenantSettingsView;
          if (result.version === settings.version) setChannel(result.pedidosYaChannel);
        }
      } catch {
        // The next poll can recover without discarding any unsaved edits.
      }
    }, 10_000);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [path, settings.version, waiting]);

  async function synchronize() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(path + "/pedidosya/sync", {
        method: "POST",
        headers: { "If-Match": String(settings.version) },
      });
      if (!response.ok) throw new Error();
      setChannel((await response.json()) as ChannelView);
    } catch {
      setError("No se pudo sincronizar. Actualizá la página y revisá la conexión.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <fieldset className="grid min-w-0 gap-4 rounded-2lg border border-border-button-default p-4 text-body-regular text-text-primary">
      <legend className="px-1 text-body-semibold">PedidosYa</legend>
      <label className="flex cursor-pointer items-center justify-between gap-3 text-body-medium">
        Habilitar PedidosYa
        <input
          type="checkbox"
          role="switch"
          checked={enabled}
          onChange={(e) => onEnabled(e.target.checked)}
          className="relative h-6 w-11 shrink-0 cursor-pointer appearance-none rounded-full bg-zinc-500 transition-colors before:absolute before:top-0.5 before:left-0.5 before:size-5 before:rounded-full before:bg-white before:shadow-sm before:transition-transform checked:bg-accent-500 checked:before:translate-x-5 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent-500"
        />
      </label>
      <div className="grid gap-1 text-caption-1-regular text-text-secondary" role="status">
        {channel ? (
          <>
            <p>
              {channel.environment === "staging" ? "Pruebas" : "Producción"} ·{" "}
              {channel.flow === "direct"
                ? "Aceptás o rechazás pedidos en Komanda."
                : "Los pedidos llegan después de aceptarlos en PedidosYa."}
            </p>
            <p>
              {channel.availability
                ? "El interruptor también solicita abrir o cerrar el local en PedidosYa."
                : "La apertura y el cierre del local se gestionan en PedidosYa."}
            </p>
            {channel.storeStatus && <p>{availabilityLabels[channel.storeStatus]}</p>}
            {channel.catalog ? (
              <p>
                {channel.catalogStatus
                  ? catalogLabels[channel.catalogStatus]
                  : "Carta pendiente de sincronización"}
              </p>
            ) : (
              <p>La publicación automática de precios aún no está habilitada para este local.</p>
            )}
          </>
        ) : (
          <p>
            Pendiente de vinculación. Podés guardar la configuración y revisar precios. Todavía no
            se reciben pedidos ni se publica la carta.
          </p>
        )}
        {error && <p>{error}</p>}
      </div>
      <label className="grid gap-2">
        <span className="flex justify-between">
          Recargo sobre el precio base <strong>+{markup}%</strong>
        </span>
        <input
          type="range"
          aria-label="Recargo de PedidosYa"
          aria-valuetext={markup + "%"}
          min={0}
          max={100}
          step={1}
          value={markup}
          disabled={!enabled}
          className="h-5 w-full cursor-pointer accent-[var(--color-accent-500)] disabled:cursor-not-allowed"
          onChange={(e) => onMarkup(e.target.valueAsNumber)}
        />
        <span className="flex justify-between text-caption-1-regular text-text-secondary">
          <span>0%</span>
          <span>100%</span>
        </span>
      </label>
      <p className="text-caption-1-regular text-text-secondary">
        El recargo se aplica a productos, combos y adicionales de este canal. No cambia los precios
        del menú QR ni del mostrador.
        {channel?.catalog &&
          enabled &&
          " La sincronización reemplaza la carta de PedidosYa con la carta de Komanda."}
      </p>
      {enabled &&
        (products.length ? (
          <details>
            <summary className="cursor-pointer">
              Vista previa · {products.length}{" "}
              {products.length === 1 ? "producto o combo" : "productos y combos"}
            </summary>
            <div className="mt-3 max-h-72 overflow-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr>
                    <th>Producto</th>
                    <th>Base</th>
                    <th>PedidosYa</th>
                  </tr>
                </thead>
                <tbody>
                  {products.map((product) => (
                    <tr key={product.id} className="border-t border-separator-border">
                      <td className="py-2">
                        {product.category} · {product.name}
                        {!product.active && " · No disponible"}
                      </td>
                      <td className="whitespace-nowrap pr-3">
                        {product.currency} {product.price}
                      </td>
                      <td className="whitespace-nowrap font-medium">
                        {product.currency} {pedidosYaPrice(product.price, markup)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-caption-1-regular text-text-secondary">
              Se excluyen artículos por peso y borradores.
            </p>
            {saved && (
              <button
                type="button"
                className="mt-3 underline"
                onClick={() => downloadMenu(products, markup)}
              >
                Descargar precios (JSON)
              </button>
            )}
          </details>
        ) : (
          <p>No hay productos por unidad ni combos para publicar.</p>
        ))}
      {!saved && (
        <p className="text-caption-1-regular">Guardá la configuración para aplicar los cambios.</p>
      )}
      {channel &&
        ((enabled && (channel.catalog || (channel.availability && !channel.storeStatus))) ||
          channel.storeStatus === "failed") && (
          <button
            type="button"
            onClick={synchronize}
            disabled={
              !saved ||
              busy ||
              Boolean(
                channel.catalogStatus &&
                ["submitting", "submitted", "in_progress"].includes(channel.catalogStatus),
              )
            }
            className="w-fit rounded-2lg border border-border-button-default px-4 py-2 disabled:opacity-50"
          >
            {busy ? "Sincronizando…" : "Sincronizar ahora"}
          </button>
        )}
    </fieldset>
  );
}
