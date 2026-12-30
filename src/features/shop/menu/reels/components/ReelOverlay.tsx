import styles from "../Reels.module.css";
import { RiFlashlightFill, RiTimeLine } from "@remixicon/react";
import type { ReactNode } from "react";
import type { KitchenPace } from "@/features/orders/domain/kitchen-pace";

export interface ReelOverlayProps {
  hiddenForMedia?: boolean;
  kitchenPace?: KitchenPace;
  price: number;
  title: string;
  description?: string | null;
  currency?: string;
  hasCartItems?: boolean;
  withCart?: boolean;
  actionRailSlot?: ReactNode;
}

export function formatReelPrice(
  price: number,
  currency: string = "ARS",
): string {
  try {
    return new Intl.NumberFormat("es-AR", {
      currency,
      maximumFractionDigits: 0,
    }).format(price);
  } catch {
    return price.toLocaleString();
  }
}

export default function ReelOverlay({
  hiddenForMedia = false,
  kitchenPace,
  price,
  title,
  description,
  currency = "ARS",
  hasCartItems = false,
  withCart = false,
  actionRailSlot,
}: ReelOverlayProps) {
  const formattedPrice = formatReelPrice(price, currency);
  const isCartActive = hasCartItems || withCart;

  return (
    <div
      data-testid="reel-overlay"
      inert={hiddenForMedia}
      className={`transition-opacity duration-200 motion-reduce:transition-none ${hiddenForMedia ? "opacity-0" : "opacity-100"} pointer-events-none absolute inset-0 z-10 flex w-full max-w-full flex-col justify-end overflow-hidden`}
    >
      <div
        data-testid="reel-scrim-bottom"
        className="pointer-events-none absolute bottom-0 left-0 right-0 z-10 h-[min(380px,66%)]"
        style={{
          background:
            "linear-gradient(to top, rgba(16,16,19,0.96) 0%, rgba(16,16,19,0.72) 45%, rgba(16,16,19,0.18) 80%, transparent 100%)",
        }}
      />

      <div
        data-testid="reel-overlay-content"
        data-with-cart={isCartActive}
        className={`${styles.summary} ${isCartActive ? styles.withCart : ""}`}
      >
        <div className={`${styles.details} liquid-glass-card min-w-0 space-y-1.5 overflow-hidden rounded-[20px]`}>
          <div className="flex flex-wrap items-center gap-1.5">
            <div
              data-testid="reel-price"
              className="inline-flex items-baseline gap-0.5 whitespace-nowrap rounded-full border border-white/12 bg-white/[0.06] px-2.5 py-0.5 text-lg leading-tight font-semibold tracking-tight text-[#f4f3f1] tabular-nums"
            >
              <span className="text-sm font-medium text-[#9ec4b5]">$</span>
              <span>{formattedPrice}</span>
            </div>
            {kitchenPace && (
              <span
                data-testid="reel-kitchen-pace"
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 text-xs font-semibold whitespace-nowrap ${
                  kitchenPace === "fast"
                    ? "border-emerald-300/25 bg-emerald-950/90 text-emerald-200"
                    : "border-amber-300/25 bg-amber-950/90 text-amber-200"
                }`}
              >
                {kitchenPace === "fast" ? <RiFlashlightFill aria-hidden size={14} /> : <RiTimeLine aria-hidden size={14} />}
                {kitchenPace === "fast" ? "Sale rápido" : "Con demora"}
              </span>
            )}
          </div>

          {/* 2. TÍTULO */}
          <h2
            data-testid="reel-title"
            className={`${styles.title} line-clamp-2 font-semibold tracking-tight text-[#f4f3f1]`}
          >
            {title}
          </h2>

          {/* 3. DESCRIPCIÓN */}
          {description ? (
            <p
              data-testid="reel-description"
              className={`${styles.description} line-clamp-2 text-[#d4d4dc]`}
            >
              {description}
            </p>
          ) : null}
        </div>
        {actionRailSlot && <div className="pointer-events-auto">{actionRailSlot}</div>}
      </div>
    </div>
  );
}
