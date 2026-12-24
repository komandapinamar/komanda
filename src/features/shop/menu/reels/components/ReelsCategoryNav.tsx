"use client";

import type { Category } from "@/types/types";
import { activeCategoryPillClassName, categoryPillClassName, inactiveCategoryPillClassName } from "../../MenuViewToolbar";

// Only move the horizontal strip. scrollIntoView here would also move the feed.
function revealCategory(button: HTMLButtonElement | null) {
  const strip = button?.parentElement;
  if (!button || !strip) return;
  const reveal = () => {
    const start = button.offsetLeft;
    const end = start + button.offsetWidth;
    if (start < strip.scrollLeft || end > strip.scrollLeft + strip.clientWidth) {
      strip.scrollLeft = (start + end - strip.clientWidth) / 2;
    }
  };

  reveal();
  if (typeof ResizeObserver === "undefined") return;
  const observer = new ResizeObserver(reveal);
  observer.observe(strip);
  observer.observe(button);
  return () => observer.disconnect();
}

export interface ReelsCategoryNavProps {
  categories: Category[];
  activeCategoryId: string | null;
  onSelectCategory?: (categoryId: string) => void;
}

export default function ReelsCategoryNav({
  categories,
  activeCategoryId,
  onSelectCategory,
}: ReelsCategoryNavProps) {
  const handleCategoryClick = (categoryId: string) => {
    onSelectCategory?.(categoryId);

    if (typeof document !== "undefined") {
      const targetReel = document.querySelector(
        `[data-category-id="${categoryId}"]`
      );
      if (targetReel && typeof targetReel.scrollIntoView === "function") {
        const prefersReducedMotion =
          typeof window !== "undefined" &&
          window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;

        targetReel.scrollIntoView({
          behavior: prefersReducedMotion ? "auto" : "smooth",
          block: "start",
        });
      }
    }
  };

  if (!categories || categories.length === 0) {
    return null;
  }

  return (
    <nav
      data-testid="reels-category-nav"
      aria-label="Categorías de menú"
      className="min-w-0"
    >
      <div className="relative flex items-center gap-1 overflow-x-auto overscroll-x-contain motion-safe:scroll-smooth [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {categories.map((cat) => {
          const isActive = activeCategoryId === cat.documentId;
          return (
            <button
              key={cat.documentId}
              ref={isActive ? revealCategory : undefined}
              type="button"
              data-testid={`category-pill-${cat.documentId}`}
              data-active={isActive ? "true" : "false"}
              aria-pressed={isActive}
              onClick={() => handleCategoryClick(cat.documentId)}
              className={`${categoryPillClassName} cursor-pointer ${
                isActive
                  ? activeCategoryPillClassName
                  : inactiveCategoryPillClassName
              }`}
            >
              <span className="truncate">{cat.name}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
