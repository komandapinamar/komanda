"use client";

import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { RiNotification3Line, RiTelegram2Fill } from "@remixicon/react";
import type { TenantSettingsView } from "./TenantSettingsPanel";

const conflict = "La configuración cambió. Recargá la página para ver el estado actual.";
const fieldAction = "-my-2 cursor-pointer py-2 text-body-2-medium text-text-primary underline underline-offset-4 hover:no-underline disabled:opacity-50";
const primaryAction = "button-press-motion inline-flex min-h-11 w-fit cursor-pointer items-center justify-center gap-2 rounded-2lg bg-button-primary px-4 text-body-2-medium text-text-white shadow-xs disabled:opacity-50";

export function TelegramCashAlerts({ settings, setSettings, fieldClassName }: {
  settings: TenantSettingsView;
  setSettings: Dispatch<SetStateAction<TenantSettingsView>>;
  fieldClassName: string;
}) {
  const [link, setLink] = useState<{ url: string; mobile: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [testQueued, setTestQueued] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const { tenantId, version, ownerCashAlertTelegram: telegram } = settings;
  const pendingUntil = telegram?.pendingUntil;
  const url = `/api/v1/tenants/${tenantId}/settings`;

  useEffect(() => {
    if (!link) return;
    const qr = canvas.current;
    if (qr) {
      void import("qrcode")
        .then(({ toCanvas }) => toCanvas(qr, link.url, { width: 176, margin: 4 }))
        .catch(() => { qr.hidden = true; });
    }
  }, [link]);

  useEffect(() => {
    if (!pendingUntil) return;
    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout>;
    let checking = false;

    async function checkLink() {
      if (!pendingUntil || controller.signal.aborted || checking || document.hidden) return;
      clearTimeout(timeout);
      checking = true;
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
      } finally {
        checking = false;
      }
      if (Date.now() >= Date.parse(pendingUntil) + 5_000) {
        setLink(null);
        setError("Recargá la página para verificar si se completó la vinculación.");
        return;
      }
      timeout = setTimeout(checkLink, 4_000);
    }

    timeout = setTimeout(checkLink, 2_000);
    document.addEventListener("visibilitychange", checkLink);
    window.addEventListener("pageshow", checkLink);
    return () => {
      controller.abort();
      clearTimeout(timeout);
      document.removeEventListener("visibilitychange", checkLink);
      window.removeEventListener("pageshow", checkLink);
    };
  }, [pendingUntil, setSettings, url, version]);

  async function change(action: "link" | "unlink" | "test") {
    setBusy(true);
    setError(null);
    setTestQueued(false);
    try {
      const response = await fetch(`${url}/telegram${action === "test" ? "/test" : ""}`, {
        method: action === "unlink" ? "DELETE" : "POST",
        headers: { "If-Match": String(version) },
      });
      if (response.status === 409) throw new Error(conflict);
      if (action === "test") {
        if (response.status === 429) throw new Error("Esperá 30 segundos entre avisos de prueba.");
        if (response.status !== 202) throw new Error("No pudimos solicitar la prueba. Volvé a intentarlo.");
        setTestQueued(true);
        return;
      }
      if (!response.ok) throw new Error("No pudimos actualizar Telegram. Volvé a intentarlo.");
      const result = await response.json();
      setSettings(current => ({
        ...current,
        version: result.version,
        ownerCashAlertTelegram: {
          available: Boolean(telegram?.available),
          connected: false,
          pendingUntil: action === "link" ? result.expiresAt : null,
        },
      }));
      if (action === "link") {
        const mobile = window.matchMedia("(pointer: coarse) and (max-width: 767px), (pointer: coarse) and (max-height: 540px)").matches;
        setLink({ url: result.url, mobile });
        if (mobile) window.location.assign(result.url);
      } else {
        setLink(null);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No pudimos actualizar Telegram.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section id="avisos-efectivo" aria-labelledby="titulo-avisos-efectivo" className="grid scroll-mt-24 gap-2 border-t border-separator-border pt-5">
      <h2 id="titulo-avisos-efectivo" className="flex items-center gap-2 text-body-semibold text-text-primary">
        <RiNotification3Line size={18} aria-hidden="true" />
        Avisos de pedidos en efectivo
      </h2>
      <p id="ayuda-avisos-efectivo" className="text-body-2-regular text-text-secondary">
        {!telegram?.available ? "Contactá a soporte de Komanda para habilitar los avisos por Telegram." :
          telegram.connected ? "Te avisaremos en el chat vinculado cada vez que se registre un pedido en efectivo." :
          "Recibí un aviso por cada pedido nuevo en efectivo, aunque ya figure como pagado."}
      </p>
      {telegram?.available && !telegram.connected && !link && (
        <button
          type="button"
          disabled={busy}
          aria-describedby="ayuda-avisos-efectivo"
          onClick={() => change("link")}
          className={primaryAction}
        >
          <RiTelegram2Fill size={18} aria-hidden="true" />
          {busy ? "Generando enlace…" : pendingUntil ? "Generar otro enlace" : "Activar avisos por Telegram"}
        </button>
      )}
      {(telegram?.connected || pendingUntil || !telegram?.available) && (
        <div className={`${fieldClassName} flex flex-wrap items-center justify-between gap-x-3 gap-y-4`}>
          <span role="status">
            {telegram?.connected ? "Telegram vinculado" : pendingUntil ? "Pendiente de activación" : "No disponible"}
          </span>
          {(telegram?.connected || pendingUntil) && (
            <button
              type="button"
              disabled={busy}
              aria-label={pendingUntil ? "Cancelar vinculación" : "Desvincular Telegram"}
              onClick={() => change("unlink")}
              className={fieldAction}
            >
              {pendingUntil ? "Cancelar" : "Desvincular"}
            </button>
          )}
        </div>
      )}
      {link && pendingUntil && (
        <div className="flex flex-wrap items-center gap-4 rounded-2lg border border-border-button-default bg-background-primary-default p-4">
          {!link.mobile && (
            <canvas ref={canvas} width="176" height="176" className="mx-auto h-auto max-w-full rounded-lg" aria-label="QR para vincular Telegram" />
          )}
          <div className="grid min-w-0 flex-1 basis-52 gap-3">
            <p className="text-body-2-regular text-text-primary">
              {link.mobile ? "En Telegram, tocá " : "Escaneá el QR con tu celular o abrí Telegram y tocá "}
              <strong>Iniciar</strong> para activar los avisos.
            </p>
            <p className="text-caption-1-regular text-text-secondary">El enlace dura 10 minutos. No lo compartas.</p>
            <a href={link.url} target="_blank" rel="noreferrer" className={primaryAction}>
              Abrir Telegram
            </a>
          </div>
        </div>
      )}
      {telegram?.connected && telegram.available && (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" disabled={busy} onClick={() => change("test")} className={primaryAction}>
            Enviar aviso de prueba
          </button>
          {testQueued && (
            <p role="status" className="text-body-2-regular text-text-secondary">
              Prueba solicitada. Revisá tu chat de Telegram en unos segundos.
            </p>
          )}
        </div>
      )}
      {error && <p role="alert" className="text-body-2-regular text-text-primary">{error}</p>}
    </section>
  );
}
