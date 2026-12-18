"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useCart } from "@/features/shop/cart/context/cart.context";
import type { AliasStatus } from "@/features/payments/domain/alias-transfer";

function pesos(value: string) {
  return Number(value).toLocaleString("es-AR", {
    style: "currency",
    currency: "ARS",
    minimumFractionDigits: 2,
  });
}

function CopyField({ label, value, text }: { label: string; value: string; text?: string }) {
  const [feedback, setFeedback] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setFeedback("Copiado");
    } catch {
      setFeedback("Seleccioná el texto");
    }
    setTimeout(() => setFeedback(""), 2200);
  }
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="text-sm text-zinc-400">{label}</p>
        <p className="select-all break-words text-xl font-semibold tabular-nums">{text ?? value}</p>
      </div>
      <button
        className="min-h-11 rounded-xl border border-white/20 px-3 text-sm font-medium hover:bg-white/10"
        onClick={copy}
        aria-label={`Copiar ${label.toLowerCase()}`}
      >
        <span aria-live="polite">{feedback || "Copiar"}</span>
      </button>
    </div>
  );
}

export default function TransferPage() {
  const { tenantSlug, clearCart, isHydrated, cartId } = useCart();
  const [state, setState] = useState<AliasStatus>();
  const [error, setError] = useState("");
  const [now, setNow] = useState(0);
  const router = useRouter();

  useEffect(() => {
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(clock);
  }, []);

  useEffect(() => {
    if (!tenantSlug || !isHydrated) return;
    const [id, originalCart] = window.location.hash.slice(1).split("/");
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const response = await fetch(
          `/api/v1/storefronts/${encodeURIComponent(tenantSlug)}/alias-transfers/${encodeURIComponent(id)}`,
          {
            method: "POST",
            cache: "no-store",
            signal: controller.signal,
          },
        );
        if (response.status === 404 || !id) {
          setError("Este enlace de pago no está disponible. Si ya transferiste, consultá al local.");
          return;
        }
        if (!response.ok) throw new Error();
        const next = (await response.json()) as AliasStatus;
        if (controller.signal.aborted) return;
        setNow(Date.now());
        setError("");
        setState(next);
        if (next.status !== "pending") {
          try {
            sessionStorage.removeItem(`komanda.alias.${tenantSlug}.${originalCart}`);
          } catch {}
          if (next.status === "approved") {
            try {
              sessionStorage.setItem(`komanda.cash-pin.${next.orderId}`, next.pickupPin);
            } catch {
              return;
            }
            if (cartId === originalCart) clearCart();
            router.replace(`/orders/status/${next.tenantId}/${next.orderId}`);
          }
          return;
        }
      } catch {
        if (controller.signal.aborted) return;
        setError("Estamos reintentando la consulta. Si ya transferiste, no repitas el pago.");
      }
      timer = setTimeout(refresh, 5000);
    }
    void refresh();
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [tenantSlug, isHydrated, cartId, clearCart, router]);

  const left =
    state?.status === "pending" ? Math.max(0, Math.ceil((Date.parse(state.expiresAt) - now) / 1000)) : 0;
  const clock = [Math.floor(left / 60), left % 60].map((n) => String(n).padStart(2, "0")).join(":");
  return (
    <main className="grid min-h-dvh place-items-center bg-[#101013] px-4 py-10 text-[#f4f3f1]">
      <section className="w-full max-w-md space-y-6 rounded-3xl border border-white/10 bg-[#19191e] p-6 sm:p-8">
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-emerald-300">
            Mercado Pago
          </p>
          <h1 className="text-2xl font-semibold tracking-tight">
            {state?.status === "approved" ? "Pago confirmado" : "Transferencia por alias"}
          </h1>
        </div>
        {!state && !error && <p role="status">Consultando el cobro…</p>}
        {state?.status === "pending" && left > 0 && !error && (
          <>
            <p className="text-sm leading-6 text-zinc-300">
              Transferí el importe exacto desde tu banco o billetera. Verificá el titular antes de enviar.
            </p>
            <div className="space-y-5 rounded-2xl bg-black/20 p-4">
              <CopyField label="Importe" value={state.amount.replace(".", ",")} text={pesos(state.amount)} />
              <CopyField label="Alias" value={state.alias} />
              <div>
                <p className="text-sm text-zinc-400">Titular</p>
                <p className="break-words font-medium">{state.holder}</p>
              </div>
            </div>
            {state.amount !== state.originalAmount && (
              <p className="text-sm text-zinc-300">
                Descontamos {pesos((Number(state.originalAmount) - Number(state.amount)).toFixed(2))} para
                identificar tu pago. Incluí los centavos.
              </p>
            )}
            <div className="flex items-center justify-between gap-2 text-emerald-300">
              <span role="status">Esperando la transferencia</span>
              <strong className="tabular-nums">{clock}</strong>
            </div>
            <p className="text-sm text-zinc-400">
              Cuando termines, volvé a esta pantalla. El pedido se confirma automáticamente.
            </p>
          </>
        )}
        {state?.status === "pending" && !left && (
          <p role="status">El plazo terminó. Estamos haciendo una última verificación. No envíes dinero.</p>
        )}
        {state?.status === "expired" && (
          <>
            <p>
              El plazo venció sin que pudiéramos confirmar el ingreso. Si ya pagaste, consultá al local antes
              de volver a intentar.
            </p>
            <a href="/checkout/pay" className="block text-emerald-300 underline">
              Volver al checkout
            </a>
          </>
        )}
        {state?.status === "verification_required" && (
          <p role="alert">
            El local necesita revisar la acreditación. Mostrale el comprobante y no repitas la transferencia.
          </p>
        )}
        {state?.status === "approved" && (
          <p>
            Tu PIN de retiro es <strong>{state.pickupPin}</strong>.{" "}
            <a href={`/orders/status/${state.tenantId}/${state.orderId}`} className="underline">
              Ver pedido
            </a>
          </p>
        )}
        {error && (
          <p role="alert" className="text-amber-300">
            {error}
          </p>
        )}
      </section>
    </main>
  );
}
