"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { AliasConfig } from "../domain/alias-transfer";

type Settings = {
  config: AliasConfig | null;
  reviews: { id: string; name: string; amount: string; createdAt: string }[];
};

const button =
  "rounded-xl bg-text-primary px-4 py-3 text-body-2-semibold text-background-primary-default disabled:opacity-50 cursor-pointer";
const field =
  "mt-1 w-full rounded-xl border border-border-component-detail-container bg-background-primary-default px-3 py-2 text-text-primary";

export function AliasSettings({ tenantId }: { tenantId: string }) {
  const [data, setData] = useState<Settings>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const load = useCallback(
    async (body?: Record<string, unknown>, signal?: AbortSignal) => {
      setBusy(true);
      setError("");
      try {
        const response = await fetch(`/api/v1/tenants/${tenantId}/integrations/mercadopago/alias`, {
          method: body ? "POST" : "GET",
          cache: "no-store",
          signal,
          ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
        });
        if (!response.ok) {
          if (
            response.status === 409 &&
            (await response.json().catch(() => null))?.code === "ALIAS_ORIGIN_UNCLEAR"
          ) {
            setError(
              "Encontramos un ingreso por CVU, pero no pudimos verificar quién lo envió. La opción sigue desactivada. Revisá el movimiento en Mercado Pago y no repitas el pago.",
            );
            return;
          }
          setError(
            response.status === 409
              ? "La prueba venció o cambió la conexión. Revisá los datos e iniciá otra prueba."
              : response.status === 422
                ? "Revisá el alias y el nombre del titular."
                : "No pudimos consultar Mercado Pago. Volvé a intentar en unos segundos.",
          );
          return;
        }
        const next: Settings = await response.json();
        if (signal?.aborted) return;
        setData(next);
        setEditing(false);
        if (body?.action === "verify" && next.config && "challenge" in next.config) {
          setError(
            "Todavía no encontramos la acreditación. Esperá unos segundos y volvé a verificar sin transferir de nuevo.",
          );
        }
      } catch {
        if (!signal?.aborted) setError("No se pudo consultar la configuración. Revisá tu conexión.");
      } finally {
        if (!signal?.aborted) setBusy(false);
      }
    },
    [tenantId],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(undefined, controller.signal);
    return () => controller.abort();
  }, [load]);

  function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    void load({ action: "start", alias: fields.get("alias"), holder: fields.get("holder") });
  }
  const config = data?.config;
  return (
    <section className="space-y-3 rounded-2xl border border-border-component-detail-container bg-background-secondary-default p-5 text-body-2-medium text-text-primary sm:p-7">
      <h3 className="text-title-3-semibold">Transferencias por alias</h3>
      {!data && !error && <p>Consultando configuración…</p>}
      {data && (!config || editing) && (
        <form onSubmit={start} className="space-y-4">
          <p>
            Usá el alias actual de la cuenta de Mercado Pago vinculada. El cliente transfiere desde su banco o
            billetera y Komanda busca el ingreso.
          </p>
          <div className="grid gap-3 md:grid-cols-2">
            <label>
              Alias de Mercado Pago
              <input
                className={field}
                name="alias"
                required
                minLength={6}
                maxLength={20}
                defaultValue={config?.alias}
                autoCapitalize="none"
                spellCheck={false}
                placeholder="mi.local.mp"
              />
            </label>
            <label>
              Titular de la cuenta
              <input
                className={field}
                name="holder"
                required
                minLength={2}
                maxLength={100}
                defaultValue={config?.holder}
                placeholder="Nombre o razón social"
              />
            </label>
          </div>
          <p>
            Para identificar cada pedido, Komanda puede descontar hasta $0,99. Un ingreso ajeno por el mismo
            importe podría coincidir. Usá una cuenta dedicada al local.
          </p>
          <label className="flex items-start gap-2">
            <input className="mt-1" type="checkbox" required />
            Confirmo que el alias y el titular pertenecen a la cuenta vinculada y autorizo la consulta de
            pagos recibidos.
          </label>
          <button className={button} disabled={busy}>
            Preparar prueba de recepción
          </button>
        </form>
      )}
      {config && !editing && (
        <>
          <p className="break-words">
            <strong>{config.alias}</strong> · {config.holder}
          </p>
          {"challenge" in config ? (
            <>
              <p>
                Desde otra cuenta, transferí una sola vez{" "}
                <strong>$ {config.challenge.amount.replace(".", ",")}</strong> al alias indicado antes de las{" "}
                {new Date(config.challenge.expiresAt).toLocaleTimeString("es-AR")}. Verificá el titular en tu
                banco antes de enviar. Es dinero real que recibe el local.
              </p>
              <p>
                La prueba confirma que podemos leer el ingreso. Mercado Pago no nos informa el texto del alias
                utilizado.
              </p>
              <div className="flex flex-wrap gap-4">
                <button className={button} disabled={busy} onClick={() => void load({ action: "verify" })}>
                  Verificar acreditación
                </button>
                <button className="underline" disabled={busy} onClick={() => setEditing(true)}>
                  Cambiar datos o repetir prueba
                </button>
              </div>
            </>
          ) : (
            <p className="text-status-lime-text">Transferencias activas · Recepción comprobada</p>
          )}
          <button
            className="underline"
            disabled={busy}
            onClick={() => {
              if (
                window.confirm(
                  "¿Desactivar las transferencias por alias? Los cobros en curso quedarán para revisión.",
                )
              )
                void load({ action: "disable" });
            }}
          >
            Desactivar transferencias
          </button>
        </>
      )}
      {error && (
        <p role="alert">
          {error}{" "}
          {!data && (
            <button className="underline" onClick={() => void load()}>
              Reintentar
            </button>
          )}
        </p>
      )}
      {!!data?.reviews.length && (
        <div className="space-y-1 border-t pt-3">
          <strong>Transferencias a revisar</strong>
          <p>Revisá los movimientos de Mercado Pago antes de preparar o devolver el pedido.</p>
          {data.reviews.map((row) => (
            <p key={row.id}>
              {row.name} · $ {row.amount.replace(".", ",")} ·{" "}
              {new Date(row.createdAt).toLocaleString("es-AR")}
            </p>
          ))}
        </div>
      )}
    </section>
  );
}
