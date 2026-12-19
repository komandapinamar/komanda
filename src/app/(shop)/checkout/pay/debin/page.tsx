"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useCart } from "@/features/shop/cart/context/cart.context";
import type { DebinAccount, DebinState } from "@/features/payments/domain/debin";

type Identification = { account: DebinAccount; confirmationId: string };
type Command = { action: "status" | "cancel" } |
  { action: "identify"; alias: string; document: string } |
  { action: "confirm"; confirmationId: string };

const primary = "w-full rounded-xl bg-emerald-400 px-4 py-3 font-semibold text-black disabled:opacity-50";
const secondary = "w-full rounded-xl border border-white/25 px-4 py-3 disabled:opacity-50";
const field = "mt-1 w-full rounded-xl border border-white/25 bg-zinc-900 p-3";

export default function DebinPage() {
  const { tenantSlug, clearCart, isHydrated, cartId } = useCart();
  const router = useRouter();
  const [state, setState] = useState<DebinState>();
  const [identity, setIdentity] = useState<Identification>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [offline, setOffline] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const current = useRef<AbortController | null>(null);

  const send = useCallback(async (command: Command) => {
    const [slug, id] = window.location.hash.slice(1).split("/");
    if (slug !== tenantSlug || !id) {
      setInvalid(true);
      return;
    }
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    if (command.action !== "status") {
      setBusy(true);
      setError("");
    }
    try {
      const response = await fetch(`/api/v1/storefronts/${encodeURIComponent(slug)}/debin/${encodeURIComponent(id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(command),
        cache: "no-store",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
      });
      if (controller.signal.aborted) return;
      if (response.status === 404) {
        setInvalid(true);
        return;
      }
      if (response.status === 422 || response.status === 409) {
        setIdentity(undefined);
        setError(response.status === 422 ? "Revisá el alias y el documento del titular de una cuenta en pesos." :
          "No pudimos validar esta solicitud. Revisá el estado o cancelá para empezar de nuevo.");
        return;
      }
      if (!response.ok) throw new Error();
      const result: DebinState | Identification = await response.json();
      if (controller.signal.aborted) return;
      setOffline(false);
      if ("account" in result) {
        setIdentity(result);
      } else {
        setState(result);
        if (result.status !== "ready") {
          setError("");
          setIdentity(undefined);
        }
      }
    } catch {
      if (!controller.signal.aborted) setOffline(true);
    } finally {
      if (!controller.signal.aborted) {
        current.current = null;
        setBusy(false);
      }
    }
  }, [tenantSlug]);

  const terminal = !!state && state.status !== "ready" && state.status !== "pending";
  useEffect(() => {
    if (invalid || terminal) return;
    const refresh = () => { if (!current.current) void send({ action: "status" }); };
    const timer = window.setInterval(refresh, 5000);
    const first = window.setTimeout(refresh, 0);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(first);
      current.current?.abort();
      current.current = null;
    };
  }, [send, terminal, invalid]);

  useEffect(() => {
    if (!terminal || !state || state.channel !== "web" || !isHydrated || state.status === "verification_required") return;
    const [, , originalCart] = window.location.hash.slice(1).split("/");
    try {
      sessionStorage.removeItem(`komanda.debin.${tenantSlug}.${originalCart}`);
      if (state.status === "approved" && state.orderId && state.pickupPin) {
        sessionStorage.setItem(`komanda.cash-pin.${state.orderId}`, state.pickupPin);
        if (cartId === originalCart) clearCart();
        router.replace(`/orders/status/${state.tenantId}/${state.orderId}`);
      }
    } catch {
      return;
    }
  }, [terminal, state, isHydrated, cartId, clearCart, tenantSlug, router]);

  const account = identity?.account;
  const ready = state?.status === "ready";
  const pending = state?.status === "pending";
  return (
    <main className="min-h-dvh bg-zinc-950 px-5 py-10 text-zinc-100">
      <section className="mx-auto max-w-md space-y-5 rounded-3xl border border-white/10 bg-zinc-900/70 p-6">
        <h1 className="text-xl font-semibold">DEBIN Spot</h1>
        {invalid ? <p>Este enlace no está disponible. Si ya aprobaste el pago, consultá al local.</p> : <>
          {!state && !offline && <p role="status">Consultando el pedido…</p>}
          {state && <div>
            <p className="text-zinc-300">{state.merchant}</p>
            <p className="text-3xl font-bold tabular-nums">
              {Number(state.amount).toLocaleString("es-AR", { style: "currency", currency: "ARS" })}
            </p>
          </div>}
          {ready && !identity && (
            <form autoComplete="off" className="space-y-4" onSubmit={event => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              void send({ action: "identify", alias: String(data.get("alias")), document: String(data.get("document")) });
            }}>
              <p>Usá los datos de tu cuenta en pesos. Después vas a aprobar un solo débito en tu banco.</p>
              <label className="block">Tu alias bancario
                <input className={field} name="alias" autoCapitalize="none" spellCheck={false} required minLength={6} maxLength={20} />
              </label>
              <label className="block">Tu DNI o CUIT/CUIL sin puntos ni guiones
                <input className={field} name="document" inputMode="numeric" required pattern="[0-9]{7,8}|[0-9]{11}" maxLength={11} />
              </label>
              <button disabled={busy || offline} className={primary}>Verificar mi cuenta</button>
            </form>
          )}
          {ready && identity && account && <div className="space-y-4">
            <h2 className="font-semibold">Revisá tu cuenta antes de continuar</h2>
            <div className="break-words text-sm leading-6">
              <p>{account.name} · {account.document}</p>
              <p>Entidad {account.bank} · {account.type}</p>
              <p>Alias {account.alias}</p>
              <p>CBU {account.cbu}</p>
            </div>
            <p>Vas a recibir una solicitud por el total indicado. El débito requiere tu aprobación en el banco.</p>
            <button className={primary} disabled={busy || offline} onClick={() => void send({
              action: "confirm", confirmationId: identity.confirmationId,
            })}>Solicitar DEBIN por este importe</button>
            <button className={secondary} disabled={busy} onClick={() => setIdentity(undefined)}>Corregir mis datos</button>
          </div>}
          {pending && <div role="status" className="space-y-3">
            <h2 className="text-lg font-semibold">Esperando la confirmación del banco</h2>
            <p>Abrí tu banco, buscá el DEBIN pendiente y comprobá el comercio y el total antes de aprobarlo.</p>
            <p>Si ya aprobaste, esperá la confirmación en esta pantalla. No vuelvas a pagar.</p>
          </div>}
          {(ready || pending) && state && <p className="text-sm text-zinc-400">
            {ready ? "Completá tus datos antes de las" : "Vencimiento estimado a las"}{" "}
            {new Date(state.expiresAt).toLocaleTimeString("es-AR")}
          </p>}
          {state?.status === "approved" && <p role="status">Pago confirmado. {state.channel === "kiosk" ?
            "Retirá tu ticket en el tótem." : `Tu PIN de retiro es ${state.pickupPin}.`}</p>}
          {state?.status === "verification_required" && <p role="alert">El comercio debe verificar el cobro. Pedí ayuda al personal y no vuelvas a pagar.</p>}
          {(state?.status === "failed" || state?.status === "expired") && <>
            <p>La solicitud {state.status === "expired" ? "venció" : "se canceló o fue rechazada"}. Si ves un débito, consultá al local antes de volver a pagar.</p>
            {state.channel === "web" && <button className={secondary} onClick={() => router.replace("/checkout/pay")}>Volver al pedido</button>}
          </>}
          {offline && <p role="alert">No pudimos verificar el estado. Seguimos consultando. No repitas el pago.</p>}
          {error && <p role="alert">{error}</p>}
          {(ready || pending) && <button className={secondary} disabled={busy || offline}
            onClick={() => void send({ action: "cancel" })}>{pending ? "Solicitar cancelación" : "Cancelar"}</button>}
        </>}
      </section>
    </main>
  );
}
