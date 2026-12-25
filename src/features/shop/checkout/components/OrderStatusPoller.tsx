"use client";

import { useEffect, useState, useRef } from "react";
import { OrderStatusNotice, OrderStatusView } from "@/features/orders/web/OrderStatusView";
import styles from "@/features/orders/web/OrderStatusView.module.css";
import QRCode from "qrcode";
import ClearCartOnSuccess from "./ClearCartOnSuccess";
import { orderTrackingPath, orderTrackingUrl } from "./order-tracking";

type OrderData = {
  orderId: string;
  tenantId?: string | null;
  purchaseNumber: string;
  fulfillmentStatus: string;
  paymentStatus: string;
  pickupPin?: string | null;
  estimatedWaitMinutes?: number | null;
  estimatedReadyAt?: string | null;
};

export function OrderStatusPoller({
  paymentId,
  trackingBaseUrl,
}: {
  paymentId: string;
  trackingBaseUrl: string;
}) {
  const [order, setOrder] = useState<OrderData | null>(null);
  const [status, setStatus] = useState<"polling" | "completed" | "timeout" | "error">("polling");
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    let attempts = 0;
    let consecutiveFailures = 0;
    const maxAttempts = 100;
    const maxConsecutiveFailures = 5;

    const stop = () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };

    const poll = async () => {
      if (!mountedRef.current) return;
      attempts++;
      try {
        const response = await fetch(`/api/v1/payments/${encodeURIComponent(paymentId)}/order-status`, {
          cache: "no-store",
        });
        if (!response.ok) throw new Error("Failed to lookup payment.");
        const data = await response.json() as {
          status: string;
          orderId: string | null;
          tenantId?: string | null;
          purchaseNumber: string | null;
          fulfillmentStatus: string | null;
          paymentStatus: string | null;
          pickupPin?: string | null;
          estimatedWaitMinutes?: number | null;
          estimatedReadyAt?: string | null;
        };
        if (!mountedRef.current) return;
        consecutiveFailures = 0;

        if (data.status === "not_found") {
          setStatus("error");
          stop();
          return;
        }

        if (data.status === "completed" && data.orderId) {
          setOrder({
            orderId: data.orderId,
            tenantId: data.tenantId ?? null,
            purchaseNumber: data.purchaseNumber ?? "",
            fulfillmentStatus: data.fulfillmentStatus ?? "",
            paymentStatus: data.paymentStatus ?? "",
            pickupPin: data.pickupPin ?? null,
            estimatedWaitMinutes: data.estimatedWaitMinutes ?? null,
            estimatedReadyAt: data.estimatedReadyAt ?? null,
          });
          setStatus("completed");
          if (data.fulfillmentStatus === "delivered" || data.fulfillmentStatus === "cancelled") {
            stop();
          }
        } else if (attempts >= maxAttempts) {
          setStatus("timeout");
          stop();
        }
      } catch {
        if (!mountedRef.current) return;
        consecutiveFailures++;
        if (consecutiveFailures >= maxConsecutiveFailures) {
          setStatus("error");
          stop();
        } else if (attempts >= maxAttempts) {
          setStatus("timeout");
          stop();
        }
      }
    };

    void poll();
    intervalRef.current = setInterval(poll, 3000);

    return () => {
      mountedRef.current = false;
      stop();
    };
  }, [paymentId]);

  // A new paymentId remounts this component (see the `key` on the caller), so
  // the previous order's PIN and QR can never linger here.

  useEffect(() => {
    if (!order?.tenantId || !order?.orderId) {
      // Nothing to render: the QR block is guarded by the same condition.
      return;
    }

    let cancelled = false;
    const trackingUrl = orderTrackingUrl(trackingBaseUrl, order.tenantId, order.orderId);

    QRCode.toDataURL(trackingUrl, {
      margin: 1,
      scale: 6,
      color: {
        dark: "#000000",
        light: "#ffffff",
      },
    })
      .then((dataUri) => {
        if (!cancelled) setQrDataUrl(dataUri);
      })
      .catch(() => {
        // Leave qrDataUrl null: the plain tracking link renders instead.
      });

    return () => {
      cancelled = true;
    };
  }, [order?.tenantId, order?.orderId, trackingBaseUrl]);

  if (status === "polling") {
    return <OrderStatusNotice loading title="Estamos confirmando tu pago…" />;
  }
  if (status === "timeout" || status === "error" || !order) {
    return (
      <OrderStatusNotice
        title={status === "timeout" ? "La confirmación está demorando" : "No pudimos confirmar tu pago"}
        description="Si ya ves el cobro en Mercado Pago, consultá en el mostrador antes de volver a pagar."
      />
    );
  }

  return (
    <OrderStatusView order={order} pin={order.pickupPin}>
      {order.paymentStatus === "paid" && <ClearCartOnSuccess />}
      {order.tenantId && order.orderId && (
        <section className={styles.tracking}>
          {qrDataUrl && (
            // eslint-disable-next-line @next/next/no-img-element -- Local data URL, https://nextjs.org/docs/messages/no-img-element
            <img src={qrDataUrl} alt={`QR de seguimiento para compra #${order.purchaseNumber}`} width={132} height={132} />
          )}
          <div>
            <h2>Seguí tu pedido</h2>
            {qrDataUrl && <p>Escaneá el QR para seguir tu pedido desde el celular.</p>}
            <a href={orderTrackingPath(order.tenantId, order.orderId)} target="_blank" rel="noopener noreferrer">
              Abrir seguimiento
            </a>
          </div>
        </section>
      )}
    </OrderStatusView>
  );
}
