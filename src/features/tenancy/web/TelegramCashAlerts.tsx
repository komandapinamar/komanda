"use client";

import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { TenantSettingsView } from "./TenantSettingsPanel";

const conflict = "La configuración cambió. Recargá la página para ver el estado actual.";
const fieldAction = "-my-2 cursor-pointer py-2 text-body-2-medium text-text-primary underline underline-offset-4 hover:no-underline disabled:opacity-50";

export function TelegramCashAlerts({ settings, setSettings, fieldClassName }: {
  settings: TenantSettingsView;
  setSettings: Dispatch<SetStateAction<TenantSettingsView>>;
  fieldClassName: string;
}) {
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const { tenantId, version, ownerCashAlertTelegram: telegram } = settings;
  const pendingUntil = telegram?.pendingUntil;
  const status = telegram?.connected ? "Telegram vinculado" :
    pendingUntil ? "Pendiente" : telegram?.available ? "Sin vincular" : "No disponible";
  const url = `/api/v1/tenants/${tenantId}/settings`;

  useEffect(() => {
    if (!link) return;
    const qr = canvas.current;
    if (qr) {
      void import("qrcode")
        .then(({ toCanvas }) => toCanvas(qr, link, { width: 176, margin: 4 }))
        .catch(() => { qr.hidden = true; });
    }
  }, [link]);

  useEffect(() => {
    if (!pendingUntil) return;
    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout>;

    async function checkLink() {
      if (!pendingUntil || controller.signal.aborted) return;
      try {
        const response = await fetch(url, { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error();
        const updated = await response.json() as TenantSettingsView;
        if (controller.signal.aborted) return;
        if (updated.version !== version || !updated.ownerCashAlertTelegram?.pendingUntil) {
          setLink(null);
          if (updated.version !== version && !(updated.version === version + 1 && updated.ownerCashAlertTelegram?.connected)) {
            setError(conflict);
            return;
          }
          setSettings(current => ({
            ...current,
            version: updated.version,
            ownerCashAlertTelegram: updated.ownerCashAlertTelegram,
          }));
          setError(updated.ownerCashAlertTelegram?.connected ? null : "El enlace venció. Generá uno nuevo para vincular Telegram.");
          return;
        }
        setError(null);
      } catch {
        if (controller.signal.aborted) return;
        setError("No pudimos verificar la vinculación. Volvemos a intentar en unos segundos.");
      }
      if (Date.now() >= Date.parse(pendingUntil) + 5_000) {
        setLink(null);
        setError("Recargá la página para verificar si se completó la vinculación.");
        return;
      }
      timeout = setTimeout(checkLink, 4_000);
    }

    timeout = setTimeout(checkLink, 2_000);
    return () => {
      controller.abort();
      clearTimeout(timeout);
    };
  }, [pendingUntil, setSettings, url, version]);

  async function change(method: "POST" | "DELETE") {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`${url}/telegram`, {
        method,
        headers: { "If-Match": String(version) },
      });
      if (response.status === 409) throw new Error(conflict);
      if (!response.ok) throw new Error("No pudimos actualizar Telegram. Volvé a intentarlo.");
      const result = await response.json();
      setSettings(current => ({
        ...current,
        version: result.version,
        ownerCashAlertTelegram: {
          available: Boolean(telegram?.available),
          connected: false,
          pendingUntil: method === "POST" ? result.expiresAt : null,
        },
      }));
      setLink(method === "POST" ? result.url : null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No pudimos actualizar Telegram.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section id="avisos-efectivo" aria-labelledby="titulo-avisos-efectivo" className="grid scroll-mt-24 gap-2 border-t border-separator-border pt-5">
      <div className="grid gap-1.5">
        <h2 id="titulo-avisos-efectivo" className="text-body-semibold text-text-primary">
          Telegram para avisos de pedidos en efectivo
        </h2>
        <p id="ayuda-avisos-efectivo" className="text-caption-1-regular text-text-secondary">
          {!telegram?.available ? "Contactá a soporte de Komanda para habilitar los avisos por Telegram." :
            pendingUntil && !link ? "Hay una vinculación pendiente. Cancelala para generar un enlace nuevo." :
            "Recibí un aviso en tu chat privado cuando haya un pedido pendiente de pago en efectivo."}
        </p>
        <div className={`${fieldClassName} flex flex-wrap items-center justify-between gap-x-2 gap-y-4`}>
          <span role="status" className={telegram?.connected ? undefined : "text-text-primary/70"}>{status}</span>
          {telegram?.connected || pendingUntil ? (
            <button
              type="button"
              disabled={busy}
              aria-label={pendingUntil ? "Cancelar vinculación" : "Desvincular Telegram"}
              onClick={() => change("DELETE")}
              className={fieldAction}
            >
              {pendingUntil ? "Cancelar" : "Desvincular"}
            </button>
          ) : telegram?.available ? (
            <button
              type="button"
              disabled={busy}
              aria-describedby="ayuda-avisos-efectivo"
              onClick={() => change("POST")}
              className={fieldAction}
            >
              {busy ? "Generando enlace…" : "Vincular Telegram"}
            </button>
          ) : null}
        </div>
      </div>
      {link && pendingUntil && (
        <div className="flex flex-wrap items-center gap-4 rounded-2lg border border-border-button-default bg-background-primary-default p-4">
          <canvas ref={canvas} width="176" height="176" className="mx-auto h-auto max-w-full rounded-lg" aria-label="QR para vincular Telegram" />
          <div className="grid min-w-0 flex-1 basis-52 gap-3">
            <p className="text-body-2-regular text-text-primary">
              Escaneá el QR o abrí el enlace y tocá <strong>Iniciar</strong> en el chat privado del bot.
              El enlace dura 10 minutos. No lo compartas.
            </p>
            <a href={link} target="_blank" rel="noreferrer" className="inline-flex h-9 w-fit items-center rounded-2lg bg-button-primary px-4 text-body-2-medium text-text-white">
              Abrir Telegram
            </a>
          </div>
        </div>
      )}
      {error && <p role="alert" className="text-body-2-regular text-text-primary">{error}</p>}
    </section>
  );
}
