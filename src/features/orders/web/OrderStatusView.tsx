import Link from "next/link";
import type { ReactNode } from "react";
import {
  RiArrowLeftLine, RiBankCardLine, RiCalendarLine, RiCheckLine,
  RiCloseLine, RiInformationLine, RiLoader4Line,
  RiReceiptLine, RiRestaurant2Line, RiShoppingBag3Line, RiTimeLine,
} from "@remixicon/react";
import { formatScheduledForDisplay } from "../domain/order-scheduling";
import styles from "./OrderStatusView.module.css";

type StatusOrder = {
  purchaseNumber: string;
  fulfillmentStatus: string;
  paymentStatus?: string | null;
  scheduledFor?: string | null;
  estimatedWaitMinutes?: number | null;
};

const steps = [
  { id: "approved", label: "Recibido", title: "Pedido recibido", Icon: RiReceiptLine },
  { id: "preparing", label: "En cocina", title: "Estamos preparando tu pedido", Icon: RiRestaurant2Line },
  { id: "ready", label: "Listo", title: "Listo para retirar", Icon: RiShoppingBag3Line },
  { id: "delivered", label: "Entregado", title: "Pedido entregado", Icon: RiCheckLine },
];

function Progress({ current }: { current: number }) {
  return (
    <ol aria-label="Estado de tu pedido" className={styles.progress}>
      {steps.map(({ id, label, Icon }, index) => (
        <li key={id} aria-current={index === current ? "step" : undefined}
          data-complete={index < current || current === steps.length - 1}>
          <span>{index < current ? <RiCheckLine aria-hidden size={18} /> : <Icon aria-hidden size={18} />}</span>
          {label}
        </li>
      ))}
    </ol>
  );
}

type Tone = "success" | "waiting" | "closed" | "loading" | "error";

function Emblem({ tone }: { tone: Tone }) {
  const Icon = {
    waiting: RiBankCardLine, closed: RiCloseLine, loading: RiLoader4Line,
    error: RiInformationLine, success: RiCheckLine,
  }[tone];
  return (
    <div aria-hidden="true" className={styles.emblem}>
      {tone === "success" && (
        <svg className={styles.sparkles} viewBox="0 0 248 116" fill="none">
          <g fill="currentColor">
            <path d="M54 7Q55 20 66 21Q55 22 54 35Q53 22 42 21Q53 20 54 7Z" />
            <path d="M203 57Q204 69 214 70Q204 71 203 83Q202 71 192 70Q202 69 203 57Z" />
            <path d="M69 81Q70 89 77 90Q70 91 69 99Q68 91 61 90Q68 89 69 81Z" />
          </g>
          <g strokeWidth="3.5" strokeLinecap="round">
            <path stroke="#efb38b" d="M25 51l8 4m149-27 5-8"/>
            <path stroke="#b3afff" d="m219 39 7-4M40 79l-5 6"/>
            <path stroke="#f9d5ba" d="m173 97 4 5"/>
          </g>
          <g fill="#efeae2"><circle cx="68" cy="53" r="2.4"/><circle cx="219" cy="91" r="2"/><circle cx="160" cy="10" r="1.8"/></g>
        </svg>
      )}
      <div className={styles.medallion}>
        {tone === "success" ? (
          <svg width="48" height="48" viewBox="0 0 48 48" fill="none">
            <path className={styles.tick} d="m10 24 9 9 19-19" pathLength="1" stroke="currentColor" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        ) : <Icon size={36} />}
      </div>
    </div>
  );
}

function StatusPage({ tone, title, subtitle, children }: {
  tone: Tone; title: string; subtitle?: string; children?: ReactNode;
}) {
  return (
    <main className={styles.page} data-tone={tone}>
      <div className={styles.content}>
        <div className={`komanda-logo ${styles.logo}`}>Komanda</div>
        <div key={tone} className={styles.hero}>
          <Emblem tone={tone} />
          <h1 aria-live="polite">{title}</h1>
          {subtitle && <p>{subtitle}</p>}
        </div>
        {children}
        {tone !== "loading" && (
          <Link href="/order" className={styles.back}>
            <RiArrowLeftLine aria-hidden size={17} /> Volver al menú
          </Link>
        )}
      </div>
    </main>
  );
}

export function OrderStatusNotice({ title, description, loading = false }: {
  title: string; description?: string; loading?: boolean;
}) {
  return <StatusPage tone={loading ? "loading" : "error"} title={title} subtitle={description} />;
}

export function OrderStatusView({ order, pin, cashPayment, children }: {
  order: StatusOrder;
  pin?: string | null;
  cashPayment?: { time: string | null; expired: boolean; onCancel: () => void };
  children?: ReactNode;
}) {
  const closed = order.fulfillmentStatus === "cancelled" || order.paymentStatus === "refunded";
  const paid = order.paymentStatus === "paid" && !closed;
  const current = steps.findIndex(step => step.id === order.fulfillmentStatus);
  const delivered = order.fulfillmentStatus === "delivered";
  const expired = cashPayment?.expired;
  const cancelledTitle = order.paymentStatus === "refunded" ? "Pago devuelto" : "Pedido cancelado";
  const scheduled = formatScheduledForDisplay(order.scheduledFor);
  const showPin = pin && !closed && !delivered && !expired && (cashPayment || paid);

  function presentation(): { tone: Tone; title: string; status: string; hint?: string } {
    if (closed) return { tone: "closed", title: cancelledTitle, status: "Este pedido ya no está activo." };
    if (paid) {
      let hint: string | undefined;
      if (order.fulfillmentStatus === "preparing" && order.estimatedWaitMinutes) {
        hint = `Tiempo estimado de preparación · ${order.estimatedWaitMinutes} min`;
      }
      return { tone: "success", title: "¡Gracias por tu compra!", status: steps[current]?.title ?? "Pedido confirmado", hint };
    }
    if (expired) return {
      tone: "error", title: "Tiempo de pago expirado",
      status: "El tiempo límite para abonar este pedido en caja ha expirado.",
    };
    if (cashPayment) return {
      tone: "waiting", title: "Esperando pago en caja", status: "Acercate a la caja para abonar",
      hint: "Tu pedido comenzará a prepararse cuando se confirme el pago.",
    };
    if (order.paymentStatus === "failed") return {
      tone: "error", title: "No se pudo completar el pago", status: "Revisá el pago antes de volver a intentarlo.",
    };
    return {
      tone: "waiting", title: "Estado de tu pedido",
      status: order.paymentStatus === "verification_required" ? "Estamos verificando tu pago" : "Esperando confirmación de pago",
    };
  }
  const { tone, title, status, hint } = presentation();

  return (
    <StatusPage tone={tone} title={title} subtitle={paid ? "Pago confirmado" : undefined}>
      <section className={styles.ticket} aria-label="Detalle del pedido">
        <div className={styles.summary}>
          <div role="status" aria-atomic="true">
            <h2 key={status}>{status}</h2>
            {hint && <p>{hint}</p>}
          </div>
          {paid && current >= 0 && <Progress current={current} />}
          {scheduled && !closed && !delivered && (
            <p className={styles.schedule} data-testid="public-order-scheduled-for">
              <RiCalendarLine aria-hidden size={16} /> Retiro programado · {scheduled} hs
            </p>
          )}
        </div>
        <div className={styles.stub}>
          <dl className={styles.codes}>
            {order.purchaseNumber && (
              <div><dt>Número de compra</dt><dd>#{order.purchaseNumber}</dd></div>
            )}
            {showPin && (
              <div>
                <dt>{cashPayment ? "PIN DE COBRO EN CAJA" : "PIN de retiro"}</dt>
                <dd className={styles.pin}>{pin}</dd>
              </div>
            )}
          </dl>
          {paid && !delivered && (
            <p>{showPin ? "Mostrá este PIN en el mostrador para retirar tu pedido." : "Guardá tu número de compra para retirar el pedido."}</p>
          )}
          {cashPayment && (
            <>
              {!expired && cashPayment.time && (
                <p className={styles.countdown} role="timer" suppressHydrationWarning>
                  <RiTimeLine aria-hidden size={16} /> Tiempo para pagar <strong suppressHydrationWarning>{cashPayment.time}</strong>
                </p>
              )}
              <button className={styles.cancel} onClick={cashPayment.onCancel} type="button">Cancelar pedido</button>
            </>
          )}
        </div>
      </section>
      {children}
    </StatusPage>
  );
}
