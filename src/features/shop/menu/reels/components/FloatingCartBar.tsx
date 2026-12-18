"use client";

import styles from "../Reels.module.css";
import { formatReelPrice } from "./ReelOverlay";

export interface FloatingCartBarProps {
  itemCount: number;
  subtotal: number;
  currency?: string;
  onOpenCart?: () => void;
}

export default function FloatingCartBar({
  itemCount,
  subtotal,
  currency = "ARS",
  onOpenCart,
}: FloatingCartBarProps) {
  const isVisible = itemCount > 0;
  const formattedSubtotal = formatReelPrice(subtotal, currency);

  return (
    <button
      type="button"
      data-testid="floating-cart-bar"
      disabled={!isVisible}
      aria-live="polite"
      aria-label={`Ver pedido, ${itemCount} ${
        itemCount === 1 ? "producto" : "productos"
      }, total $${formattedSubtotal}`}
      onClick={(event) => {
        event.stopPropagation();
        onOpenCart?.();
      }}
      className={`${styles.cartBar} group group-has-[[data-media-held]]/reels:opacity-0 group-has-[[data-media-held]]/reels:pointer-events-none group-has-[[data-media-held]]/reels:duration-200 motion-reduce:transition-none liquid-prism-ring liquid-glass-pill z-40 flex items-center gap-2 rounded-full p-1.5 pl-3 text-[#f4f3f1] select-none cursor-pointer transition duration-250 hover:border-white/25 active:scale-[0.98] ${
        isVisible
          ? "translate-y-0 scale-100 opacity-100 pointer-events-auto"
          : "translate-y-32 scale-95 opacity-0 pointer-events-none invisible"
      }`}
    >
      <span
        data-testid="floating-cart-count"
        className="flex h-9 min-w-9 shrink-0 items-center justify-center rounded-full bg-[#ff4d2d] px-1 font-semibold tabular-nums text-white"
      >
        {itemCount}
      </span>
      <span
        data-testid="floating-cart-label"
        className="mr-auto text-left font-medium leading-tight tracking-tight"
      >
        Ver pedido
      </span>
      <span className="flex h-full shrink-0 items-center gap-2 rounded-full bg-[#f4f3f1] px-3 text-[#141416] shadow-sm group-hover:bg-white">
        <span
          data-testid="floating-cart-subtotal"
          className="font-semibold tracking-tight tabular-nums"
        >
          ${formattedSubtotal}
        </span>
        <svg
          className="size-5 transition-transform duration-200 group-hover:translate-x-0.5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M5 12h14M12 5l7 7-7 7" />
        </svg>
      </span>
    </button>
  );
}
