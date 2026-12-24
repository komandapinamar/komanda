"use client";

import type { Category } from "@/types/types";
import { activeCategoryPillClassName, categoryPillClassName, inactiveCategoryPillClassName } from "../../MenuViewToolbar";

// Measure from the first pill so manual scrolling and previous spacers cancel out.
function positionCategory(button: HTMLButtonElement) {
  const strip = button.parentElement;
  const first = strip?.firstElementChild;
  const last = strip?.lastElementChild;
  if (!strip || !first || !last) return;

  const left = first.getBoundingClientRect().left;
  const right = last.getBoundingClientRect().right;
  const pill = button.getBoundingClientRect();
  const width = strip.clientWidth;
  const target = button === first ? 0 : pill.left - left + (pill.width - width) / 2;

  // Supply only the missing space at each end, even when every category fits.
  strip.style.setProperty("--category-start", `${Math.max(0, -target)}px`);
  strip.style.setProperty("--category-end", `${Math.max(0, target + width - (right - left))}px`);
  strip.scrollLeft = Math.max(0, target);
}

function revealCategory(button: HTMLButtonElement | null) {
  const strip = button?.parentElement;
  if (!button || !strip) return;
  positionCategory(button);
  if (typeof ResizeObserver === "undefined") return;
  const observer = new ResizeObserver(() => positionCategory(button));
  observer.observe(strip);
  for (const pill of strip.children) observer.observe(pill);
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
      <div className="relative flex items-center gap-1 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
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
              onClick={(event) => {
                if (isActive) positionCategory(event.currentTarget);
                handleCategoryClick(cat.documentId);
              }}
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
