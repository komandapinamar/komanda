"use client";

import { useEffect, useRef, useState } from "react";
import {
  restoreCartBackup,
  useOptionalCart,
} from "@/features/shop/cart/context/cart.context";
import { OrderStatusNotice, OrderStatusView } from "./OrderStatusView";

export type PublicOrderStatusData = {
  purchaseNumber: string;
  fulfillmentStatus: string;
  pickupPin?: string | null;
  paymentStatus?: string | null;
  tender?: string | null;
  scheduledFor?: string | null;
  paymentExpiresAt?: string | null;
};

export function formatRemainingTime(
  expiresAt: string | Date | null | undefined,
  now: number = Date.now(),
): {
  formatted: string;
  isExpired: boolean;
  remainingSeconds: number;
} {
  if (!expiresAt) {
    return { formatted: "00:00", isExpired: false, remainingSeconds: 0 };
  }
  const expiryTime = new Date(expiresAt).getTime();
  if (Number.isNaN(expiryTime)) {
    return { formatted: "00:00", isExpired: false, remainingSeconds: 0 };
  }
  const diffMs = expiryTime - now;
  const remainingSeconds = Math.max(0, Math.floor(diffMs / 1000));
  const isExpired = diffMs <= 0;
  const minutes = Math.floor(remainingSeconds / 60);
  const seconds = remainingSeconds % 60;
  const formatted = `${minutes.toString().padStart(2, "0")}:${seconds
    .toString()
    .padStart(2, "0")}`;
  return { formatted, isExpired, remainingSeconds };
}

export function PublicOrderStatus({
  tenantId,
  orderId,
  initialOrder,
  initialPin,
}: {
  tenantId: string;
  orderId: string;
  initialOrder?: PublicOrderStatusData | null;
  initialPin?: string | null;
}) {
  const [order, setOrder] = useState<PublicOrderStatusData | null>(
    initialOrder ?? null,
  );
  const [error, setError] = useState<string | null>(null);
  const [searchPin, setSearchPin] = useState<string | null>(null);
  const [now, setNow] = useState<number>(() => Date.now());
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const cancellingRef = useRef(false);
  const prevPaymentStatusRef = useRef<string | null>(
    initialOrder?.paymentStatus ?? null,
  );

  const cart = useOptionalCart();

  const handleOpenCancelModal = () => {
    setCancelError(null);
    setShowCancelModal(true);
  };

  const handleCloseCancelModal = () => {
    if (isCancelling) return;
    setShowCancelModal(false);
    setCancelError(null);
  };

  const handleConfirmCancel = async () => {
    if (cancellingRef.current) return;

    if (!/^\d{4}$/.test(displayedPin)) {
      setCancelError(
        "No pudimos recuperar el PIN de tu pedido. Actualizá la página e intentá nuevamente.",
      );
      return;
    }

    cancellingRef.current = true;
    setIsCancelling(true);
    setCancelError(null);

    try {
      const response = await fetch(
        `/api/v1/public/orders/${encodeURIComponent(tenantId)}/${encodeURIComponent(orderId)}/cancel-unpaid`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({ pickupPin: displayedPin }),
        },
      );

      const data = await response.json().catch(() => null);

      if (!response.ok) {
        if (response.status === 409 && data?.code === "ORDER_ALREADY_PAID") {
          setCancelError(
            "El pedido ya fue cobrado en caja y no puede ser cancelado.",
          );
        } else if (
          response.status === 422 &&
          data?.code === "INVALID_PICKUP_PIN"
        ) {
          setCancelError("El PIN de retiro no coincide.");
        } else {
          setCancelError(
            data?.detail ||
              data?.error?.message ||
              "No se pudo cancelar el pedido. Intenta nuevamente.",
          );
        }
        cancellingRef.current = false;
        setIsCancelling(false);
        return;
      }

      if (cart) {
        cart.restoreCartBackup();
      } else {
        restoreCartBackup();
      }

      setOrder((prev) =>
        prev
          ? { ...prev, fulfillmentStatus: "cancelled" }
          : {
              purchaseNumber: "",
              fulfillmentStatus: "cancelled",
            },
      );
      setShowCancelModal(false);
      cancellingRef.current = false;
      setIsCancelling(false);

      // Full navigation remounts the storefront so the restored cart backup
      // is hydrated from localStorage.
      window.location.assign("/order");
    } catch (err) {
      cancellingRef.current = false;
      setIsCancelling(false);
      setCancelError(
        err instanceof Error
          ? err.message
          : "Ocurrió un error al cancelar el pedido.",
      );
    }
  };

  // Resolve the pickup PIN from sessionStorage (preferred, kept out of URLs)
  // with a legacy `?pin=` query fallback, then scrub it from the address bar.
  useEffect(() => {
    if (typeof window === "undefined") return;

    let resolved: string | null = null;
    try {
      resolved = window.sessionStorage.getItem(
        `komanda.cash-pin.${orderId}`,
      );
    } catch {
      resolved = null;
    }

    if (!resolved) {
      const pinFromUrl = new URLSearchParams(window.location.search).get("pin");
      if (pinFromUrl) {
        resolved = pinFromUrl;
        try {
          window.sessionStorage.setItem(
            `komanda.cash-pin.${orderId}`,
            pinFromUrl,
          );
        } catch {
          // ignore storage failures
        }
      }
    }

    if (resolved) {
      setSearchPin(resolved);
    }

    if (window.location.search.includes("pin=")) {
      const cleanUrl = `${window.location.pathname}${window.location.hash}`;
      window.history.replaceState(null, "", cleanUrl);
    }
  }, [orderId]);

  // Update timer every second when payment is pending
  useEffect(() => {
    if (!order?.paymentExpiresAt || order.paymentStatus !== "pending") return;
    const interval = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => clearInterval(interval);
  }, [order?.paymentExpiresAt, order?.paymentStatus]);

  // Vibrate upon transitioning from pending to paid
  useEffect(() => {
    if (
      order?.paymentStatus === "paid" &&
      prevPaymentStatusRef.current === "pending"
    ) {
      if (typeof navigator !== "undefined" && "vibrate" in navigator) {
        try {
          navigator.vibrate([200, 100, 200]);
        } catch {
          // Ignore vibration errors if unsupported
        }
      }
    }
    if (order?.paymentStatus) {
      prevPaymentStatusRef.current = order.paymentStatus;
    }
  }, [order?.paymentStatus]);

  // Polling loop
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const poll = async () => {
      try {
        const response = await fetch(
          `/api/v1/public/orders/${encodeURIComponent(tenantId)}/${encodeURIComponent(orderId)}/status`,
          {
            cache: "no-store",
            headers: {
              "ngrok-skip-browser-warning": "true",
              Accept: "application/json",
            },
          },
        );
        if (!response.ok) {
          throw new Error(
            response.status === 404
              ? "Pedido no encontrado"
              : "No pudimos consultar tu pedido",
          );
        }
        const contentType = response.headers.get("content-type") ?? "";
        if (!contentType.includes("application/json")) {
          throw new Error("No pudimos consultar tu pedido");
        }
        const status = (await response.json()) as PublicOrderStatusData;
        if (!active) return;
        setOrder((prev) => ({
          ...status,
          pickupPin: status.pickupPin ?? prev?.pickupPin ?? null,
        }));
        setError(null);
        if (
          status.fulfillmentStatus === "delivered" ||
          status.fulfillmentStatus === "cancelled"
        ) {
          return;
        }
      } catch (cause) {
        if (!active) return;
        setError(
          cause instanceof Error
            ? cause.message
            : "No pudimos consultar tu pedido",
        );
      }
      if (active) {
        timer = setTimeout(() => {
          void poll();
        }, 3000);
      }
    };

    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [tenantId, orderId]);

  const displayedPin = initialPin || searchPin || order?.pickupPin || "";
  const isCancelled = order?.fulfillmentStatus === "cancelled";
  const isCashPending =
    order?.paymentStatus === "pending" &&
    order?.tender === "cash" &&
    !isCancelled;
  const { formatted, isExpired } = formatRemainingTime(order?.paymentExpiresAt, now);

  if (!order) {
    return (
      <OrderStatusNotice
        loading={!error}
        title={error || "Consultando tu pedido…"}
        description={error ? "Verificá el enlace del ticket o consultá en el mostrador." : undefined}
      />
    );
  }

  return (
    <>
      <OrderStatusView
        order={order}
        pin={displayedPin}
        cashPayment={isCashPending ? {
          time: order.paymentExpiresAt ? formatted : null,
          expired: isExpired,
          onCancel: handleOpenCancelModal,
        } : undefined}
      />
      {showCancelModal && isCashPending ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="cancel-modal-title"
        >
          <div className="w-full max-w-sm rounded-3xl border border-white/15 bg-[#1c1c20] p-6 text-left shadow-2xl space-y-4">
            <h2
              id="cancel-modal-title"
              className="text-lg font-bold text-zinc-100"
            >
              ¿Cancelar este pedido?
            </h2>
            <p className="text-sm text-zinc-300">
              Se cancelará tu pedido en efectivo pendiente y se recuperarán los
              productos en tu carrito para que puedas modificarlos.
            </p>
            {cancelError ? (
              <div
                className="rounded-lg bg-red-500/10 border border-red-500/30 p-3 text-xs text-red-400"
                role="alert"
              >
                {cancelError}
              </div>
            ) : null}
            <div className="flex gap-3 pt-2">
              <button
                type="button"
                disabled={isCancelling}
                onClick={handleCloseCancelModal}
                className="flex-1 rounded-full border border-zinc-600 bg-transparent py-3 text-sm font-semibold text-zinc-200 hover:bg-zinc-800 transition-colors disabled:opacity-50 cursor-pointer"
              >
                No, mantener
              </button>
              <button
                type="button"
                disabled={isCancelling}
                onClick={handleConfirmCancel}
                className="flex-1 rounded-full bg-red-600 py-3 text-sm font-semibold text-white hover:bg-red-500 transition-colors disabled:opacity-50 cursor-pointer"
              >
                {isCancelling ? "Cancelando..." : "Sí, cancelar"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
