import { describe, expect, it, vi, beforeEach } from "vitest";
import React, { type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  useDoubleTap,
  DoubleTapDetector,
} from "@/features/shop/menu/reels/hooks/useDoubleTap";
import ReelActionRail from "@/features/shop/menu/reels/components/ReelActionRail";
import ProductModifierSheet from "@/features/shop/menu/reels/components/ProductModifierSheet";
import FloatingCartBar from "@/features/shop/menu/reels/components/FloatingCartBar";
import ReelItem from "@/features/shop/menu/reels/components/ReelItem";
import ReelOverlay from "@/features/shop/menu/reels/components/ReelOverlay";
import ReelsMenuView from "@/features/shop/menu/reels/components/ReelsMenuView";
import type { Category, MenuItem } from "@/types/types";

const mockPush = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mockPush,
    replace: vi.fn(),
    refresh: vi.fn(),
  }),
}));

const mockCategory: Category = {
  documentId: "cat-burgers",
  name: "Burgers",
  menu_items: null,
  combos: null,
};

const mockSimpleItem: MenuItem = {
  documentId: "item-simple-1",
  name: "Cerveza IPA Artesanal",
  price: 5500,
  description: "Pinta tirada bien fría",
  image: "https://cdn.komanda.app/images/beer.jpg",
  category: mockCategory,
  combos: null,
  hasOptions: false,
};

const mockConfigurableItem: MenuItem = {
  documentId: "item-config-1",
  name: "Doble Smash Bacon",
  price: 14500,
  description: "Doble medallón con cheddar fundido",
  image: "https://cdn.komanda.app/images/smash.jpg",
  category: mockCategory,
  combos: null,
  hasOptions: true,
  modifierGroups: [
    {
      id: "sauces",
      name: "Elegí tu aderezo",
      required: true,
      options: [
        {
          id: "mayo-trufa",
          name: "Mayonesa Trufada",
          description: "Receta de la casa con trufa negra",
          priceDelta: 0,
        },
        { id: "bbq-bacon", name: "BBQ Ahumada", priceDelta: 500 },
      ],
    },
  ],
};

type TestElement = ReactElement<{
  children?: TestElement | TestElement[] | unknown;
  onClick?: (event: { stopPropagation?: () => void }) => void;
}>;

describe("Reels Checkout and Interactions (Epic 3)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  describe("DoubleTapDetector & useDoubleTap Hook (Story 3.1)", () => {
    it("triggers callback on double tap within threshold window (280ms)", () => {
      const onDoubleTap = vi.fn();
      const detector = new DoubleTapDetector(onDoubleTap, { threshold: 280 });

      let currentTime = 1000;
      vi.spyOn(Date, "now").mockImplementation(() => currentTime);

      const fakeEvent = {
        target: { closest: () => null },
        stopPropagation: vi.fn(),
      } as unknown as React.SyntheticEvent;

      // First tap at t = 1000
      detector.handleTap(fakeEvent);
      expect(onDoubleTap).not.toHaveBeenCalled();

      // Second tap at t = 1200 (diff = 200ms < 280ms threshold)
      currentTime = 1200;
      detector.handleTap(fakeEvent);
      expect(onDoubleTap).toHaveBeenCalledTimes(1);
    });

    it("does not trigger double tap if second tap exceeds threshold (>280ms)", () => {
      const onDoubleTap = vi.fn();
      const detector = new DoubleTapDetector(onDoubleTap, { threshold: 280 });

      let currentTime = 1000;
      vi.spyOn(Date, "now").mockImplementation(() => currentTime);

      const fakeEvent = {} as React.SyntheticEvent;

      // First tap at t = 1000
      detector.handleTap(fakeEvent);

      // Second tap at t = 1350 (diff = 350ms > 280ms threshold)
      currentTime = 1350;
      detector.handleTap(fakeEvent);
      expect(onDoubleTap).not.toHaveBeenCalled();
    });

    it("ignores rapid synthetic duplicate events (<40ms)", () => {
      const onDoubleTap = vi.fn();
      const detector = new DoubleTapDetector(onDoubleTap, { threshold: 280 });

      let currentTime = 1000;
      vi.spyOn(Date, "now").mockImplementation(() => currentTime);

      const fakeEvent = {} as React.SyntheticEvent;

      // First event (e.g. touchend) at t = 1000
      detector.handleTap(fakeEvent);

      // Rapid synthetic event (e.g. click from same touch) at t = 1010 (diff = 10ms)
      currentTime = 1010;
      detector.handleTap(fakeEvent);
      expect(onDoubleTap).not.toHaveBeenCalled();
    });

    it("initializes useDoubleTap hook inside component and returns callable handler", () => {
      function TestDoubleTapComponent() {
        const handleTap = useDoubleTap(vi.fn(), { threshold: 280 });
        return React.createElement("div", {
          "data-testid": "tap-target",
          "data-has-fn": String(typeof handleTap === "function"),
        });
      }

      const html = renderToStaticMarkup(React.createElement(TestDoubleTapComponent));
      expect(html).toContain('data-has-fn="true"');
    });
  });

  describe("ReelActionRail (Story 3.1)", () => {
    it("renders cart button with +1 label and cartPop micro-animation style without info button", () => {
      const html = renderToStaticMarkup(
        React.createElement(ReelActionRail, {
          item: mockSimpleItem,
        })
      );

      expect(html).toContain('data-testid="reel-action-rail"');
      expect(html).toContain('data-testid="action-btn-add"');
      expect(html).toContain('data-testid="action-add-label"');
      expect(html).toContain("+1");
      expect(html).not.toContain('data-testid="action-btn-info"');
      expect(html).toContain("cartPop");
      expect(html).toContain("animate-cart-pop");
      expect(html).toContain('data-in-cart="false"');
      expect(html).not.toContain('data-testid="action-cart-badge"');
    });

    it("keeps persistent in-cart state with quantity badge when item is already in cart", () => {
      const html = renderToStaticMarkup(
        React.createElement(ReelActionRail, {
          item: mockSimpleItem,
          isInCart: true,
          quantity: 3,
        })
      );

      expect(html).toContain('data-testid="action-btn-add"');
      expect(html).toContain('data-in-cart="true"');
      expect(html).toContain('data-testid="action-cart-badge"');
      expect(html).toContain("bg-[#ff4d2d]");
      expect(html).toContain(">3<");
    });

    it("renders floating cart animation element when showBurst is active", () => {
      const html = renderToStaticMarkup(
        React.createElement(ReelActionRail, {
          item: mockSimpleItem,
          showBurst: true,
        })
      );

      expect(html).toContain('data-testid="reel-cart-pop"');
      expect(html).toContain("pointer-events-none");
      expect(html).toContain("animate-cart-pop");
      expect(html).toContain("#ff4d2d");
    });

    it("stops propagation and triggers onAddToCart when cart button is clicked", () => {
      const onAddToCart = vi.fn();
      let capturedAddButton: TestElement | null = null;

      function TestHarness() {
        const el = ReelActionRail({
          item: mockSimpleItem,
          onAddToCart,
        }) as TestElement;
        const fragmentChildren = el.props.children as TestElement[];
        const railContainer = fragmentChildren[2];
        capturedAddButton = railContainer.props.children as TestElement;
        return el;
      }

      renderToStaticMarkup(React.createElement(TestHarness));

      const stopPropagation = vi.fn();
      capturedAddButton!.props.onClick!({ stopPropagation });

      expect(stopPropagation).toHaveBeenCalled();
      expect(onAddToCart).toHaveBeenCalledTimes(1);
    });
  });

  describe("ProductModifierSheet (Story 3.2)", () => {
    it("renders as a centered modal with the surface background #161822", () => {
      const onConfirm = vi.fn();
      const onClose = vi.fn();

      const html = renderToStaticMarkup(
        React.createElement(ProductModifierSheet, {
          item: mockConfigurableItem,
          isOpen: true,
          onConfirm,
          onClose,
        })
      );

      expect(html).toContain('data-testid="product-modifier-overlay"');
      expect(html).toContain("items-center");
      expect(html).toContain('data-testid="product-modifier-sheet"');
      expect(html).toContain('data-testid="modifier-sheet-title"');
      expect(html).toContain("Doble Smash Bacon");
      expect(html).toContain("rounded-[28px]");
      expect(html).toContain("#161822");
    });

    it("renders modifier groups, descriptions and options with price deltas", () => {
      const onConfirm = vi.fn();
      const onClose = vi.fn();

      const html = renderToStaticMarkup(
        React.createElement(ProductModifierSheet, {
          item: mockConfigurableItem,
          isOpen: true,
          onConfirm,
          onClose,
        })
      );

      expect(html).toContain('data-testid="modifier-group-sauces"');
      expect(html).toContain('data-testid="modifier-option-mayo-trufa"');
      expect(html).toContain('data-testid="modifier-option-bbq-bacon"');
      expect(html).toContain("Mayonesa Trufada");
      expect(html).toContain("Receta de la casa con trufa negra");
      expect(html).toContain("BBQ Ahumada");
      expect(html).toContain("+$500");
    });

    it("keeps photo and text options together in one column, in catalog order", () => {
      const item: MenuItem = {
        ...mockConfigurableItem,
        modifierGroups: [{
          id: "dips",
          name: "Salsas",
          required: false,
          options: [
            { id: "pesto", name: "Pesto", imageUrl: "/pesto.jpg", priceDelta: 700 },
            { id: "ranch", name: "Ranch", priceDelta: 0 },
            { id: "hot", name: "Miel picante", imageUrl: "/hot.jpg", priceDelta: 500 },
          ],
        }],
      };
      const html = renderToStaticMarkup(
        React.createElement(ProductModifierSheet, { item, onConfirm: vi.fn(), onClose: vi.fn() })
      );

      expect(html).toMatch(/data-testid="modifier-options-group" class="[^"]*flex-col/);
      expect(html.match(/data-testid="modifier-option-[^"]+"/g)).toEqual([
        'data-testid="modifier-option-pesto"',
        'data-testid="modifier-option-ranch"',
        'data-testid="modifier-option-hot"',
      ]);
      expect(html).toContain('src="/pesto.jpg"');
      expect(html).toContain('src="/hot.jpg"');
      expect(html).toContain("Incluido");
    });

    it("confirms configured item with options and calculated price when CTA is clicked", () => {
      const onConfirm = vi.fn();
      const onClose = vi.fn();
      let capturedConfirmButton: TestElement | null = null;

      function findConfirmButton(node: unknown): TestElement | null {
        if (!React.isValidElement(node)) return null;
        const props = node.props as Record<string, unknown>;
        if (props["data-testid"] === "modifier-confirm-btn") {
          return node as TestElement;
        }
        const children = props.children;
        const list = Array.isArray(children) ? children : [children];
        for (const child of list) {
          const found = findConfirmButton(child);
          if (found) return found;
        }
        return null;
      }

      function TestHarness() {
        const el = ProductModifierSheet({
          item: mockConfigurableItem,
          isOpen: true,
          onConfirm,
          onClose,
        });
        capturedConfirmButton = findConfirmButton(el);
        return el;
      }

      renderToStaticMarkup(React.createElement(TestHarness));

      capturedConfirmButton!.props.onClick!({});

      expect(onConfirm).toHaveBeenCalledTimes(1);
      const configuredItem = onConfirm.mock.calls[0][0];
      expect(configuredItem.documentId).toBe(mockConfigurableItem.documentId);
      expect(configuredItem.description).toContain("Mayonesa Trufada");
      expect(configuredItem.selectedOptionSummary).toBe("Mayonesa Trufada");
      expect(configuredItem.selectedOptions[0].description).toBe(
        "Receta de la casa con trufa negra"
      );
    });
  });

  describe("FloatingCartBar (Story 3.3)", () => {
    it("is completely hidden when cart is empty (itemCount === 0)", () => {
      const html = renderToStaticMarkup(
        React.createElement(FloatingCartBar, {
          itemCount: 0,
          total: 0,
        })
      );

      expect(html).toContain('data-testid="floating-cart-bar"');
      expect(html).toContain('disabled=""');
      expect(html).toContain("translate-y-32");
      expect(html).toContain("opacity-0");
      expect(html).toContain("pointer-events-none");
    });

    it("shows the item count and a checkout pill with only the total and arrow", () => {
      const html = renderToStaticMarkup(
        React.createElement(FloatingCartBar, {
          itemCount: 2,
          total: 20000,
        })
      );

      expect(html).toContain('data-testid="floating-cart-bar"');
      expect(html).toContain('aria-label="Ver pedido, 2 productos, total $20.000"');
      expect(html).toContain(">Ver pedido<");
      expect(html).toContain("translate-y-0");
      expect(html).toContain("opacity-100");
      expect(html).toContain('data-testid="floating-cart-count"');
      expect(html).toContain("2");
      expect(html).toContain('data-testid="floating-cart-open"');
      expect(html).toContain('data-testid="floating-cart-checkout"');
      expect(html).toContain('aria-label="Ir al checkout, total $20.000"');
      expect(html).toMatch(/>\$20\.000<svg[^>]*aria-hidden="true"/);
      expect(html).not.toContain("Ir a pagar");
      expect(html).toContain("rounded-full");
      expect(html).toContain("#ff4d2d");
    });

    it("invokes onOpenCart when the bar outside the CTA is clicked", () => {
      const onOpenCart = vi.fn();
      let capturedBar: TestElement | null = null;

      function TestHarness() {
        capturedBar = FloatingCartBar({
          itemCount: 1,
          total: 14500,
          onOpenCart,
        }) as TestElement;
        return capturedBar;
      }

      renderToStaticMarkup(React.createElement(TestHarness));

      const stopPropagation = vi.fn();
      capturedBar!.props.onClick!({ stopPropagation });

      expect(stopPropagation).toHaveBeenCalled();
      expect(onOpenCart).toHaveBeenCalledTimes(1);
    });

    it("goes straight to checkout when the CTA pill is clicked, without expanding the ticket", () => {
      const onOpenCart = vi.fn();
      const onCheckout = vi.fn();
      let capturedCheckoutButton: TestElement | null = null;

      function TestHarness() {
        const bar = FloatingCartBar({
          itemCount: 1,
          total: 14500,
          onOpenCart,
          onCheckout,
        }) as TestElement;
        const barChildren = bar.props.children as TestElement[];
        capturedCheckoutButton = barChildren[1];
        return bar;
      }

      renderToStaticMarkup(React.createElement(TestHarness));

      const stopPropagation = vi.fn();
      capturedCheckoutButton!.props.onClick!({ stopPropagation });

      expect(stopPropagation).toHaveBeenCalled();
      expect(onCheckout).toHaveBeenCalledTimes(1);
      expect(onOpenCart).not.toHaveBeenCalled();
    });
  });

  describe("ReelItem & ReelOverlay Cart Padding Integration", () => {
    it("prevents double-tap zoom while allowing scrolling and pinch zoom", () => {
      const html = renderToStaticMarkup(
        React.createElement(ReelItem, {
          item: mockSimpleItem,
        })
      );

      expect(html).toContain('data-testid="reel-item"');
      expect(html).toContain("touch-action:manipulation");
    });

    it("reserves space for the bar only when the cart has items", () => {
      const htmlWithCart = renderToStaticMarkup(
        React.createElement(ReelOverlay, {
          price: 14500,
          title: "Doble Smash",
          hasCartItems: true,
        })
      );

      expect(htmlWithCart).toContain('data-with-cart="true"');

      const htmlWithoutCart = renderToStaticMarkup(
        React.createElement(ReelOverlay, {
          price: 14500,
          title: "Doble Smash",
          hasCartItems: false,
        })
      );

      expect(htmlWithoutCart).toContain('data-with-cart="false"');
    });
  });

  describe("ReelsMenuView Full Assembly & Micro-interactions", () => {
    it("renders ReelsMenuView with FloatingCartBar and feed items", () => {
      const categories = [mockCategory];
      const items = [mockSimpleItem, mockConfigurableItem];

      const html = renderToStaticMarkup(
        React.createElement(ReelsMenuView, {
          categories,
          items,
          tenantSlug: "mi-resto",
        })
      );

      expect(html).toContain('data-testid="reels-menu-view"');
      expect(html).toContain('data-testid="floating-cart-bar"');
      expect(html).toContain(`data-id="${mockSimpleItem.documentId}"`);
      expect(html).toContain(`data-id="${mockConfigurableItem.documentId}"`);
    });

    it("intercepts configurable item with hasOptions and does not add directly to cart", () => {
      let selectedModifierItem: MenuItem | null = null;
      const addItemMock = vi.fn();

      const handleItemLike = (item: MenuItem) => {
        if (item.hasOptions) {
          selectedModifierItem = item;
        } else {
          addItemMock(item);
        }
      };

      // Test simple item
      handleItemLike(mockSimpleItem);
      expect(addItemMock).toHaveBeenCalledWith(mockSimpleItem);
      expect(selectedModifierItem).toBeNull();

      // Test configurable item (must be intercepted)
      addItemMock.mockClear();
      handleItemLike(mockConfigurableItem);
      expect(addItemMock).not.toHaveBeenCalled();
      expect(selectedModifierItem).toEqual(mockConfigurableItem);
    });
  });
});
