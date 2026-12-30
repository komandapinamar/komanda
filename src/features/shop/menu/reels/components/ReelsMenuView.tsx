"use client";

import styles from "../Reels.module.css";
import { useMemo, useState, useCallback, useEffect } from "react";
import MenuViewToolbar from "../../MenuViewToolbar";
import type { Category, MenuItem } from "@/types/types";
import MenuAnalyticsTracker from "@/features/shop/analytics/MenuAnalyticsTracker";
import { usePublicDirectoryUrl } from "@/features/tenancy/web/usePublicDirectoryUrl";
import ReelFeedContainer from "./ReelFeedContainer";
import ReelItem from "./ReelItem";
import ReelsCategoryNav from "./ReelsCategoryNav";
import FloatingCartBar from "./FloatingCartBar";
import ProductModifierSheet from "./ProductModifierSheet";
import CartPanel from "@/features/shop/cart/components/CartPanel";
import { useOptionalCart } from "@/features/shop/cart/context/cart.context";
import { useStartCheckout } from "@/features/shop/cart/hooks/useStartCheckout";
import { useReelsMediaLifecycle } from "../hooks/useReelsMediaLifecycle";
import { useBrowserChromeOffset } from "../hooks/useBrowserChromeOffset";
import { useKitchenPace } from "../hooks/useKitchenPace";

export interface ReelsMenuViewProps {
  categories: Category[];
  items: MenuItem[];
  tenantSlug?: string;
  tenantName?: string;
  ownerNotice?: string;
  orderingAvailable?: boolean;
}

export default function ReelsMenuView({
  categories,
  items,
  tenantSlug,
  tenantName,
  ownerNotice,
  orderingAvailable = true,
}: ReelsMenuViewProps) {
  const cartContext = useOptionalCart();
  const itemCount = cartContext?.itemCount ?? 0;
  const total = cartContext?.total ?? 0;
  const addItem = cartContext?.addItem;
  const startCheckout = useStartCheckout(cartContext?.beginCheckout);
  const chromeOffset = useBrowserChromeOffset();

  const [selectedItemForModifiers, setSelectedItemForModifiers] =
    useState<MenuItem | null>(null);
  const [isCartOpen, setIsCartOpen] = useState(false);
  const directoryUrl = usePublicDirectoryUrl(tenantSlug);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const targetItemId = params.get("item");
    if (!targetItemId) return;

    let highlightTimer: NodeJS.Timeout | undefined;

    const scrollTimer = setTimeout(() => {
      try {
        const safeId =
          typeof CSS !== "undefined" && CSS.escape
            ? CSS.escape(targetItemId)
            : targetItemId;
        const el = document.querySelector(`[data-item-id="${safeId}"]`);
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "start" });
          el.classList.add(
            "ring-2",
            "ring-[var(--color-accent-secondary)]",
            "transition-all",
            "duration-500",
          );
          highlightTimer = setTimeout(() => {
            el.classList.remove(
              "ring-2",
              "ring-[var(--color-accent-secondary)]",
            );
          }, 2500);
        }
      } catch {
        // Ignore selector errors
      }
    }, 400);

    return () => {
      clearTimeout(scrollTimer);
      if (highlightTimer) clearTimeout(highlightTimer);
    };
  }, []);

  const feedItems = useMemo(() => {
    const result = [...items];
    for (const category of categories) {
      for (const combo of category.combos ?? []) {
        if (!result.some((entry) => entry.documentId === combo.documentId)) {
          result.push({
            documentId: combo.documentId,
            kind: "combo",
            name: combo.name,
            price: combo.price,
            basePrice: combo.price,
            description: combo.description,
            image: combo.image,
            category,
            combos: null,
            videoUrl: null,
            comboMedia: combo.comboMedia,
            hasOptions: false,
            modifierGroups: [],
          });
        }
      }
    }
    return result;
  }, [categories, items]);

  const kitchenPace = useKitchenPace(orderingAvailable && feedItems.length ? tenantSlug : undefined);

  const initialCategoryId = useMemo(() => {
    if (categories.length > 0) {
      return categories[0].documentId;
    }
    return feedItems[0]?.category?.documentId ?? null;
  }, [categories, feedItems]);

  const [targetCategoryId, setTargetCategoryId] = useState<string | null>(null);
  const { activeCategoryId, registerReelElement, registerVideoElement } =
    useReelsMediaLifecycle({
      initialCategoryId,
      onActiveCategoryChange(id) {
        setTargetCategoryId((target) => target === id ? null : target);
      },
    });

  const handleAddToCart = useCallback(
    (item: MenuItem) => {
      if (item.hasOptions) {
        setSelectedItemForModifiers(item);
      } else {
        addItem?.(item);
      }
    },
    [addItem],
  );

  const handleConfirmModifiers = useCallback(
    (configuredItem: MenuItem) => {
      addItem?.(configuredItem);
      if (typeof window !== "undefined") {
        window.setTimeout(() => {
          setSelectedItemForModifiers(null);
        }, 240);
      } else {
        setSelectedItemForModifiers(null);
      }
    },
    [addItem],
  );

  const handleCloseModifiers = useCallback(() => {
    setSelectedItemForModifiers(null);
  }, []);

  const handleOpenCart = useCallback(() => {
    setIsCartOpen(true);
  }, []);

  const handleCloseCart = useCallback(() => {
    setIsCartOpen(false);
  }, []);

  const handleCheckout = useCallback(() => {
    void startCheckout();
  }, [startCheckout]);

  return (
    <div
      data-testid="reels-menu-view"
      className="group/reels fixed inset-0 flex w-full items-center justify-center overflow-hidden bg-[#141416] text-[#f4f3f1]"
      style={{ height: `min(100dvh, calc(100% - ${chromeOffset}px))` }}
    >
      {tenantSlug ? <MenuAnalyticsTracker tenantSlug={tenantSlug} /> : null}

      {tenantName ? <h1 className="sr-only">Menú de {tenantName}</h1> : null}
      <a
        href={directoryUrl}
        data-testid="reels-komanda-home-link"
        aria-label="Volver al menú principal de Komanda"
        title="Volver al menú principal de Komanda"
        className="komanda-logo pointer-events-auto absolute top-5 left-6 z-40 hidden font-sans text-2xl font-normal tracking-tighter text-white normal-case transition hover:opacity-80 [@media(min-width:900px)_and_(min-height:540px)]:inline-block"
      >
        Komanda
      </a>

      <div className={styles.frame}>
        <ReelFeedContainer
          onUserScroll={({ currentTarget: feed }) => {
            if (!targetCategoryId) return;
            feed.scrollTo({ top: feed.scrollTop, behavior: "instant" });
            setTargetCategoryId(null);
          }}
        >
          {/* Reels vertical feed */}
          {feedItems.length > 0 ? (
            feedItems.map((item, index) => {
              const categoryId = item.category?.documentId;
              return (
                <ReelItem
                  key={item.documentId}
                  item={item}
                  priority={index === 0}
                  kitchenPace={kitchenPace?.[item.documentId]}
                  categoryId={categoryId}
                  hasCartItems={itemCount > 0}
                  withCart={itemCount > 0}
                  onAddToCart={handleAddToCart}
                  onOpenModifiers={(it) => setSelectedItemForModifiers(it)}
                  itemRef={(el) =>
                    registerReelElement(item.documentId, el, {
                      categoryId,
                      index,
                    })
                  }
                  videoRef={(el) => registerVideoElement(item.documentId, el)}
                />
              );
            })
          ) : (
            <div
              data-testid="reels-empty-state"
              className="flex h-full flex-1 flex-col items-center justify-center space-y-3 p-6 text-center"
            >
              <div className="liquid-glass-pill flex size-14 items-center justify-center rounded-full text-xl">
                ✦
              </div>
              <h2 className="text-xl font-medium tracking-tight text-[#f4f3f1]">
                Menú en preparación
              </h2>
              <p className="max-w-xs text-sm text-[#c2c2cc]">
                Pronto podrás ver y pedir todos los platos de nuestra carta aquí.
              </p>
            </div>
          )}
          {ownerNotice && (
            <footer className={`shrink-0 snap-end px-5 pt-5 text-center text-xs text-[#c2c2cc] ${
              itemCount > 0 ? "pb-28" : "pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))]"
            }`}>
              {ownerNotice}
            </footer>
          )}
        </ReelFeedContainer>

        <div
          data-testid="reel-scrim-top"
          className="pointer-events-none absolute inset-x-0 top-0 z-20"
          style={{
            height: "calc(var(--top) + 130px)",
            background: "linear-gradient(to bottom, rgba(20,20,22,0.88), rgba(20,20,22,0.35) 60%, transparent)",
          }}
        />
        <div className={styles.header}>
          <MenuViewToolbar mode="reels">
            <ReelsCategoryNav
              categories={categories}
              activeCategoryId={targetCategoryId ?? activeCategoryId}
              onSelectCategory={(id) => setTargetCategoryId(id === activeCategoryId ? null : id)}
            />
          </MenuViewToolbar>
          {!orderingAvailable ? (
            <div className="liquid-glass-pill mt-2 rounded-full px-4 py-2 text-center text-sm font-medium text-amber-200">
              Pedidos online no disponibles temporalmente.
            </div>
          ) : null}
        </div>

        <FloatingCartBar
          itemCount={itemCount}
          total={total}
          onOpenCart={handleOpenCart}
          onCheckout={handleCheckout}
        />
      </div>

      {/* Bottom Sheet modal for product modifiers / sauces */}
      {selectedItemForModifiers ? (
        <ProductModifierSheet
          key={selectedItemForModifiers.documentId}
          item={selectedItemForModifiers}
          isOpen={true}
          onConfirm={handleConfirmModifiers}
          onClose={handleCloseModifiers}
        />
      ) : null}

      {/* Cart Drawer with CartPanel */}
      <div
        data-testid="reels-cart-drawer"
        aria-hidden={!isCartOpen}
        inert={!isCartOpen}
        className={`absolute inset-0 z-50 flex flex-col justify-end transition-opacity duration-[450ms] ease-[cubic-bezier(0.32,0.72,0,1)] ${
          isCartOpen
            ? "opacity-100 pointer-events-auto"
            : "opacity-0 pointer-events-none"
        }`}
      >
        {/* Backdrop */}
        <button
          type="button"
          data-testid="reels-cart-backdrop"
          aria-label="Cerrar carrito"
          onClick={handleCloseCart}
          className={`absolute inset-0 bg-black/70 transition-opacity duration-500 ${
            isCartOpen ? "opacity-100 backdrop-blur-sm" : "opacity-0"
          }`}
        />

        {/* Drawer content */}
        <div
          className={`${styles.drawer} relative z-10 mx-auto flex h-[88%] w-full flex-col overflow-hidden p-2 transition-transform duration-[450ms] ease-[cubic-bezier(0.32,0.72,0,1)] will-change-transform ${
            isCartOpen ? "translate-y-0" : "translate-y-full"
          }`}
        >
          <div className={`${styles.ticketViewport} min-h-0 flex-1`}>
            {cartContext ? <CartPanel /> : null}
          </div>
        </div>
      </div>
    </div>
  );
}
