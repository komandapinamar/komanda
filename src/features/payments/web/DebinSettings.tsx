"use client";

import { useEffect, useState } from "react";
import type { DebinSettings as Settings } from "../domain/debin";

export function DebinSettings({ tenantId }: { tenantId: string }) {
  const url = `/api/v1/tenants/${tenantId}/integrations/debin`;
  const [settings, setSettings] = useState<Settings>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void fetch(url, { signal: controller.signal, cache: "no-store" })
      .then(response => response.ok ? response.json() : undefined)
      .then(data => { if (!controller.signal.aborted) setSettings(data); })
      .catch(() => { if (!controller.signal.aborted) setError("No pudimos consultar DEBIN Spot."); });
    return () => controller.abort();
  }, [url]);

  async function toggle(enabled: boolean) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      if (!response.ok) throw new Error();
      setSettings(await response.json());
    } catch {
      setError("No se pudo cambiar DEBIN Spot. Revisá la configuración y las solicitudes pendientes.");
    } finally {
      setBusy(false);
    }
  }

  if (!settings) return error ? <p role="alert">{error}</p> : null;
  if (!settings.available && !settings.reviews.length) return null;
  return (
    <section className="space-y-3 rounded-2xl border border-border-component-detail-container bg-background-secondary-default p-6 text-text-primary">
      <h3 className="text-title-3-semibold">DEBIN Spot · BIND</h3>
      {settings.available && <>
        <p>El cliente autoriza un único débito por el total del pedido a favor de {settings.merchant}.</p>
        <button type="button" className="rounded-xl border px-4 py-3" disabled={busy}
          onClick={() => toggle(!settings.enabled)}>
          {settings.enabled ? "Desactivar nuevos cobros" : "Activar DEBIN Spot"}
        </button>
      </>}
      {error && <p role="alert">{error}</p>}
      {!!settings.reviews.length && <>
        <h4 className="font-semibold">Cobros a revisar en BIND antes de volver a cobrar</h4>
        <ul>{settings.reviews.map(review => (
          <li key={review.id} className="break-words py-1">
            {new Date(review.createdAt).toLocaleString("es-AR")} · ARS {review.amount} · Referencia {review.originId}{review.paymentId && ` · DEBIN ${review.paymentId}`}
          </li>
        ))}</ul>
      </>}
    </section>
  );
}
