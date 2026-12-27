"use client";

import type { Category } from "@/types/types";
import { activeCategoryPillClassName, categoryPillClassName, inactiveCategoryPillClassName } from "../../MenuViewToolbar";

function positionCategory(button: HTMLButtonElement, previousLeft?: number) {
  const strip = button.parentElement;
  const first = strip?.firstElementChild;
  const last = strip?.lastElementChild;
  if (!strip || !first || !last) return;

  const left = first.getBoundingClientRect().left;
  const second = first.nextElementSibling?.getBoundingClientRect();
  const lastRect = last.getBoundingClientRect();
  const pill = button.getBoundingClientRect();
  const width = strip.clientWidth;
  const start = second
    ? Math.max(0, (width - second.width) / 2 - (second.left - left))
    : 0;
  const end = Math.max(0, width - (lastRect.right - left), (width - lastRect.width) / 2);
  const offset = button === first ? 0 : pill.left - left + (pill.width - width) / 2;
  const target = start + offset;
  const initial = !strip.style.getPropertyValue("--category-start");

  strip.style.setProperty("--category-start", `${start}px`);
  strip.style.setProperty("--category-end", `${end}px`);
  if (target !== previousLeft) {
    strip.scrollTo({
      left: target,
      behavior: initial || previousLeft !== undefined ? "instant" : "auto",
    });
  }
  return target;
}

function revealCategory(button: HTMLButtonElement | null) {
  const strip = button?.parentElement;
  if (!button || !strip) return;
  let left = positionCategory(button);
  if (typeof ResizeObserver === "undefined") return;
  const observer = new ResizeObserver(() => {
    left = positionCategory(button, left);
  });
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
    const targetReel = document.querySelector(`[data-category-id="${categoryId}"]`);
    if (!targetReel) return;

    onSelectCategory?.(categoryId);
    const prefersReducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    targetReel.scrollIntoView({
      behavior: prefersReducedMotion ? "auto" : "smooth",
      block: "start",
    });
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
