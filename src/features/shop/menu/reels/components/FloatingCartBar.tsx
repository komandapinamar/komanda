"use client";

import { useCallback, type MouseEvent } from "react";
import CartCheckoutPill from "@/features/shop/cart/components/CartCheckoutPill";
import { useBrowserChromeOffset } from "../hooks/useBrowserChromeOffset";

export interface FloatingCartBarProps {
  itemCount: number;
  total: number;
  onOpenCart?: () => void;
  onCheckout?: () => void;
}

export default function FloatingCartBar({
  itemCount,
  total,
  onOpenCart,
  onCheckout,
}: FloatingCartBarProps) {
  const isVisible = itemCount > 0;
  const formattedTotal = total.toLocaleString("es-AR");
  const chromeOffset = useBrowserChromeOffset();

  const handleOpenCart = useCallback(
    (e: MouseEvent<HTMLElement>) => {
      e.stopPropagation();
      onOpenCart?.();
    },
    [onOpenCart],
  );

  const handleCheckout = useCallback(
    (e: MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      onCheckout?.();
    },
    [onCheckout],
  );

  return (
    <div
      data-testid="floating-cart-bar"
      aria-live="polite"
      onClick={isVisible ? handleOpenCart : undefined}
      className={`group liquid-prism-ring liquid-glass-pill fixed left-3.5 right-3.5 z-40 mx-auto flex w-[calc(100vw-1.75rem)] max-w-[calc(100vw-1.75rem)] items-center justify-between rounded-full p-1.5 pl-4 text-[#f4f3f1] select-none cursor-pointer transition-all duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] hover:border-white/25 active:scale-[0.98] sm:w-full sm:max-w-[26rem] md:!bottom-[calc(4vh+1rem)] ${
        isVisible
          ? "translate-y-0 scale-100 opacity-100 pointer-events-auto"
          : "translate-y-32 scale-95 opacity-0 pointer-events-none invisible"
      }`}
      style={{
        position: "fixed",
        borderRadius: "9999px",
        bottom: `calc(${chromeOffset}px + env(safe-area-inset-bottom, 0px) + 1rem)`,
      }}
    >
      {/* Left: Dabbit-style status indicator + count + refined label.
          Tapping here (or anywhere outside the CTA) expands the ticket. */}
      <button
        type="button"
        data-testid="floating-cart-open"
        aria-label={`Ver carrito, ${itemCount} ${
          itemCount === 1 ? "producto" : "productos"
        }, total $${formattedTotal}`}
        onClick={isVisible ? handleOpenCart : undefined}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-full text-left"
      >
        <div
          data-testid="floating-cart-count"
          className="flex size-7 shrink-0 items-center justify-center rounded-full border border-white/15 bg-white/[0.08] text-xs font-medium tabular-nums text-[#f4f3f1]"
        >
          {itemCount}
        </div>
        <div className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className="size-1.5 shrink-0 rounded-full bg-[#ff4d2d]"
          />
          <span
            data-testid="floating-cart-label"
            className="truncate text-sm font-medium tracking-tight text-[#f4f3f1]"
          >
            {itemCount === 1
              ? "1 producto en pedido"
              : `${itemCount} productos en pedido`}
          </span>
        </div>
      </button>

      <CartCheckoutPill
        testId="floating-cart-checkout"
        formattedTotal={formattedTotal}
        onClick={isVisible ? handleCheckout : undefined}
      />
    </div>
  );
}
