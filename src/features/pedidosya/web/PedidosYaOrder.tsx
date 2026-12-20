"use client";

import { useEffect, useState } from "react";
import type { AdminDashboardOrder } from "@/types/types";
import { rejectReasons, type RejectReason } from "../domain/types";

const reasons: Record<RejectReason, string> = {
  ITEM_UNAVAILABLE: "Producto agotado",
  CLOSED: "Local cerrado",
  TOO_BUSY: "Cocina saturada",
  MENU_ACCOUNT_SETTINGS: "Error de carta o precio",
  TECHNICAL_PROBLEM: "Problema técnico",
};

export function PedidosYaSummary({
  order,
  kitchen = false,
}: {
  order: AdminDashboardOrder;
  kitchen?: boolean;
}) {
  const info = order.pedidosYa;
  if (!info) return null;
  const method = {
    rider: "Repartidor de PedidosYa",
    vendor: "Envío propio",
    pickup: "Retiro en local",
  }[info.delivery];
  return (
    <div className="space-y-1 rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-sm text-rose-100">
      <p className="font-semibold">
        {info.test && "PRUEBA · NO PREPARAR · "}PedidosYa #{info.shortCode || info.code} · {method}
      </p>
      {info.promisedAt && (
        <p>
          Horario solicitado ·{" "}
          {new Date(info.promisedAt).toLocaleString("es-AR", {
            timeZone: "America/Argentina/Buenos_Aires",
            dateStyle: "short",
            timeStyle: "short",
          })}
        </p>
      )}
      {info.courierArrived && <p>El repartidor está esperando.</p>}
      {!kitchen && info.address && <p>{info.address}</p>}
      {!kitchen && order.paymentStatus === "pending" && (
        <p>
          {info.delivery === "rider"
            ? "El repartidor cobra al cliente."
            : "Cobro contra entrega · $" + (info.collectFromCustomer ?? order.total)}
        </p>
      )}
      {!kitchen && info.delivery === "rider" && Number(info.payRestaurant) > 0 && (
        <p>Recibir del repartidor · ${info.payRestaurant}</p>
      )}
      {info.stockWarning && <p>Revisá el stock y los productos sin vincular.</p>}
      {info.pendingAction && <p role="status">Esperando confirmación de PedidosYa…</p>}
      {info.syncError && (
        <p role="alert">Cambio sin confirmar. Revisá el pedido antes de reintentar.</p>
      )}
    </div>
  );
}

export type Decision =
  | { fulfillmentStatus: "preparing"; preparationMinutes?: number }
  | { fulfillmentStatus: "cancelled"; reason: RejectReason };

export function PedidosYaDecision({
  order,
  disabled,
  onDecision,
}: {
  order: AdminDashboardOrder;
  disabled: boolean;
  onDecision: (decision: Decision) => void;
}) {
  const [minutes, setMinutes] = useState("");
  const [reason, setReason] = useState<RejectReason | "">("");
  const [rejecting, setRejecting] = useState(false);
  const [seconds, setSeconds] = useState<number | null>(null);
  const info = order.pedidosYa;
  const deadline = info?.expiresAt;
  useEffect(() => {
    if (!deadline) return;
    const timer = setInterval(() => {
      const left = Math.max(0, Math.ceil((Date.parse(deadline) - Date.now()) / 1000));
      setSeconds(left);
      if (!left) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [deadline]);
  if (!info || info.pendingAction) return null;
  return (
    <fieldset className="grid gap-3 text-sm text-white" disabled={disabled || seconds === 0}>
      {seconds !== null && (
        <p className="text-amber-300 tabular-nums">
          {seconds
            ? "Responder en " +
              Math.floor(seconds / 60) +
              ":" +
              String(seconds % 60).padStart(2, "0")
            : "Plazo vencido"}
        </p>
      )}
      {rejecting ? (
        <>
          <label>
            Motivo del rechazo
            <select
              className="mt-1 w-full rounded-lg bg-zinc-800 p-2"
              value={reason}
              onChange={(e) => setReason(e.target.value as RejectReason)}
            >
              <option value="">Elegí un motivo</option>
              {rejectReasons.map((key) => (
                <option key={key} value={key}>
                  {reasons[key]}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            disabled={!reason}
            className="rounded-full bg-rose-600 py-2 disabled:opacity-50"
            onClick={() => reason && onDecision({ fulfillmentStatus: "cancelled", reason })}
          >
            Confirmar rechazo
          </button>
        </>
      ) : (
        <>
          {(!info.promisedAt || (info.delivery !== "rider" && !info.preOrder)) && (
            <label>
              {info.delivery === "vendor" ? "Tiempo hasta la entrega" : "Tiempo estimado"}
              <select
                className="mt-1 w-full rounded-lg bg-zinc-800 p-2"
                value={minutes}
                onChange={(e) => setMinutes(e.target.value)}
              >
                <option value="">
                  {info.promisedAt ? "Horario solicitado" : "20 min (sugerido)"}
                </option>
                {[5, 10, 15, 20, 25, 30, 40, 45, 60, 90, 120].map((n) => (
                  <option key={n} value={n}>
                    {n} min
                  </option>
                ))}
              </select>
            </label>
          )}
          <button
            type="button"
            className="rounded-full bg-emerald-400 py-2 font-medium text-zinc-950 disabled:opacity-50"
            onClick={() =>
              onDecision({
                fulfillmentStatus: "preparing",
                preparationMinutes: minutes ? Number(minutes) : undefined,
              })
            }
          >
            {info.test ? "Aceptar prueba" : "Aceptar y preparar"}
          </button>
        </>
      )}
      <button
        type="button"
        className="rounded-full border border-white/20 py-2"
        onClick={() => setRejecting(!rejecting)}
      >
        {rejecting ? "Volver" : "Rechazar"}
      </button>
    </fieldset>
  );
}
