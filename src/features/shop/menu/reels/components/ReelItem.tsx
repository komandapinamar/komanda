"use client";

import { useState, useCallback, useMemo } from "react";
import type { MenuItem } from "@/types/types";
import type { KitchenPace } from "@/features/orders/domain/kitchen-pace";
import ReelMedia from "./ReelMedia";
import ReelOverlay from "./ReelOverlay";
import ReelActionRail from "./ReelActionRail";
import { useMediaHold } from "../hooks/useMediaHold";
import { useDoubleTap } from "../hooks/useDoubleTap";
import { useOptionalCart } from "@/features/shop/cart/context/cart.context";

export interface ReelItemProps {
  item: MenuItem;
  priority?: boolean;
  kitchenPace?: KitchenPace;
  categoryId?: string;
  hasCartItems?: boolean;
  withCart?: boolean;
  videoRef?: React.Ref<HTMLVideoElement>;
  itemRef?: React.Ref<HTMLDivElement>;
  actionRailSlot?: React.ReactNode;
  onAddToCart?: (item: MenuItem) => void;
  onOpenModifiers?: (item: MenuItem) => void;
  onOpenInfo?: (item: MenuItem) => void;
}

export default function ReelItem({
  item,
  priority,
  kitchenPace,
  categoryId,
  hasCartItems = false,
  withCart = false,
  videoRef,
  itemRef,
  actionRailSlot,
  onAddToCart,
  onOpenModifiers,
  onOpenInfo,
}: ReelItemProps) {
  const resolvedCategoryId = categoryId ?? item.category?.documentId;
  const isCartActive = hasCartItems || withCart;
  const cartContext = useOptionalCart();

  const quantityInCart = useMemo(() => {
    if (!cartContext) return 0;
    return (
      cartContext.items.find(
        (cartLine) => cartLine.item.documentId === item.documentId
      )?.quantity ?? 0
    );
  }, [cartContext, item.documentId]);

  const [showBurst, setShowBurst] = useState(false);

  const handleAction = useCallback(() => {
    if (item.hasOptions) {
      if (onOpenModifiers) {
        onOpenModifiers(item);
      } else if (onAddToCart) {
        onAddToCart(item);
      }
      return;
    }

    if (onAddToCart) {
      onAddToCart(item);
    } else if (cartContext) {
      cartContext.addItem(item);
    }

    // Cart burst animation feedback (state itself persists in the cart)
    setShowBurst(true);
    setTimeout(() => setShowBurst(false), 650);
  }, [cartContext, item, onAddToCart, onOpenModifiers]);

  const { holding, suppressTap, handlers } = useMediaHold();
  const handleTap = useDoubleTap(
    handleAction,
    { threshold: 280 }
  );

  const resolvedActionRail = actionRailSlot ?? (
    <ReelActionRail
      item={item}
      onAddToCart={handleAction}
      isInCart={quantityInCart > 0}
      quantity={quantityInCart}
      showBurst={showBurst}
      onOpenInfo={() => onOpenInfo?.(item)}
    />
  );

  return (
    <article
      ref={itemRef}
      data-testid="reel-item"
      data-id={item.documentId}
      data-item-id={item.documentId}
      data-category-id={resolvedCategoryId}
      role="region"
      aria-label={`Plato: ${item.name}, Precio: $${item.price}`}
      data-media-held={holding || undefined}
      className="relative w-full max-w-full h-full overflow-hidden flex flex-col justify-end [scroll-snap-align:start] [scroll-snap-stop:always] shrink-0 select-none bg-[#141416]"
      style={{
        scrollSnapAlign: "start",
        scrollSnapStop: "always",
        touchAction: "manipulation",
      }}
    >
      <div
        {...handlers}
        className="absolute inset-0 [-webkit-touch-callout:none]"
        onDragStart={(event) => event.preventDefault()}
        onContextMenu={(event) => event.preventDefault()}
        onClick={(event) => {
          if (!suppressTap.current) handleTap(event);
        }}
      >
        <ReelMedia
          image={item.image}
          priority={priority}
          videoUrl={item.videoUrl}
          comboMedia={item.comboMedia}
          alt={item.name}
          videoRef={videoRef}
        />
      </div>
      <ReelOverlay
        hiddenForMedia={holding}
        kitchenPace={kitchenPace}
        price={item.price}
        title={item.name}
        description={item.description}
        hasCartItems={isCartActive}
        withCart={isCartActive}
        actionRailSlot={resolvedActionRail}
      />
    </article>
  );
}
