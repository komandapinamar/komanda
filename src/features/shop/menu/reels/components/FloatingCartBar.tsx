"use client";

import { useCallback, type MouseEvent } from "react";
import CartCheckoutPill from "@/features/shop/cart/components/CartCheckoutPill";
import styles from "../Reels.module.css";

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
      inert={!isVisible}
      onClick={isVisible ? handleOpenCart : undefined}
      className={`${styles.cartBar} group group-has-[[data-media-held]]/reels:opacity-0 group-has-[[data-media-held]]/reels:pointer-events-none group-has-[[data-media-held]]/reels:duration-200 motion-reduce:transition-none liquid-prism-ring liquid-glass-pill z-40 flex items-center gap-2 rounded-full p-1.5 pl-3 text-[#f4f3f1] select-none cursor-pointer transition duration-250 hover:border-white/25 active:scale-[0.98] ${
        isVisible
          ? "translate-y-0 scale-100 opacity-100 pointer-events-auto"
          : "translate-y-32 scale-95 opacity-0 pointer-events-none invisible"
      }`}
    >
      {/* Left: Dabbit-style status indicator + count + refined label.
          Tapping here (or anywhere outside the CTA) expands the ticket. */}
      <button
        type="button"
        data-testid="floating-cart-open"
        disabled={!isVisible}
        aria-label={`Ver pedido, ${itemCount} ${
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
            Ver pedido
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
