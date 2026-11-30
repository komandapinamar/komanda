"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";

const PIN_OFFSET = 12;
const COMPACT_OFFSET = 28;
const DIRECTION_DELTA = 8;

/**
 * Floating directory navigation. Scroll state lives here so the scroll
 * listener re-renders only this small header instead of the whole directory
 * (tenant cards, map tiles and the background canvas), which is what made the
 * animation stutter on mobile.
 */
export function DirectoryHeader() {
  const slotRef = useRef<HTMLDivElement>(null);
  const [isPinned, setIsPinned] = useState(false);
  const [isScrolled, setIsScrolled] = useState(false);
  const [showRegister, setShowRegister] = useState(true);

  useEffect(() => {
    let frame = 0;
    let lastScrollY = Math.max(
      window.scrollY,
      document.documentElement.scrollTop,
      document.body.scrollTop,
    );

    const update = () => {
      frame = 0;
      const scrollY = Math.max(
        window.scrollY,
        document.documentElement.scrollTop,
        document.body.scrollTop,
      );
      const pinned =
        (slotRef.current?.getBoundingClientRect().top ?? 1) < 0 ||
        scrollY > PIN_OFFSET;
      const compact = scrollY > COMPACT_OFFSET;

      // Same-value updaters let React bail out instead of re-rendering.
      setIsPinned((current) => (current === pinned ? current : pinned));
      setIsScrolled((current) => (current === compact ? current : compact));

      if (!compact) {
        setShowRegister((current) => (current ? current : true));
        lastScrollY = scrollY;
      } else if (Math.abs(scrollY - lastScrollY) > DIRECTION_DELTA) {
        const next = scrollY < lastScrollY;
        setShowRegister((current) => (current === next ? current : next));
        lastScrollY = scrollY;
      }
    };

    // One React update per animation frame at most; raw scroll events fire far
    // more often on touch devices.
    const onScroll = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(update);
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("scroll", onScroll, {
      capture: true,
      passive: true,
    });
    frame = window.requestAnimationFrame(update);
    return () => {
      window.removeEventListener("scroll", onScroll);
      document.removeEventListener("scroll", onScroll, true);
      window.cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <div ref={slotRef} className="relative z-30 h-[65px]">
      <header
        className={`${
          isPinned ? "fixed inset-x-0 top-3 z-50" : "relative pt-4"
        } px-4 transition-[padding] duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none sm:px-8 lg:px-10`}
      >
        <div
          className={`liquid-prism-ring liquid-glass-pill mx-auto flex w-full min-w-0 items-center justify-between gap-2 rounded-full transition-[max-width,padding,transform,box-shadow] duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none ${
            isScrolled
              ? "max-w-md scale-[0.95] px-3.5 py-1.5 shadow-[0_18px_40px_-8px_rgba(0,0,0,0.75)]"
              : "max-w-5xl scale-100 px-3 py-3 sm:px-6"
          }`}
        >
          <div className="min-w-0 shrink-0 pl-1">
            <Link
              className={`komanda-logo font-sans font-normal tracking-tighter text-white normal-case transition-[font-size,opacity] duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none hover:opacity-80 ${
                isScrolled ? "text-base" : "text-xl sm:text-2xl"
              }`}
              href="/"
            >
              Komanda
            </Link>
          </div>

          <div className="flex min-w-0 shrink-0 items-center gap-1 sm:gap-2">
            <Link
              href="/about"
              className={`hidden shrink-0 whitespace-nowrap rounded-full font-medium text-[#d4d4dc] transition-[padding,font-size,background-color,color] duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] hover:bg-white/[0.06] hover:text-white motion-reduce:transition-none sm:inline-flex ${
                isScrolled
                  ? "px-2.5 py-1 text-[11px]"
                  : "px-2 py-2 text-xs sm:px-4 sm:py-1.5"
              }`}
            >
              Nosotros
            </Link>
            <Link
              href="/login"
              className={`hidden shrink-0 whitespace-nowrap rounded-full font-medium text-[#d4d4dc] transition-[padding,font-size,background-color,color] duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none hover:bg-white/[0.06] hover:text-white ${
                isScrolled
                  ? "px-2.5 py-1 text-[11px]"
                  : "px-2 py-2 text-xs sm:px-4 sm:py-1.5"
              }`}
            >
              Ingresar
            </Link>
            <div
              aria-hidden={isPinned && !showRegister}
              className={`flex items-center overflow-hidden transition-[max-width,opacity,transform] duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none ${
                isPinned && !showRegister
                  ? "pointer-events-none max-w-0 translate-x-2 opacity-0"
                  : "max-w-48 translate-x-0 opacity-100"
              }`}
            >
              <Link
                href="/register"
                aria-label="Registrar Negocio"
                tabIndex={isPinned && !showRegister ? -1 : undefined}
                className={`inline-flex items-center justify-center whitespace-nowrap rounded-full bg-[#f4f3f1] font-medium text-[#141416] transition-[padding,font-size,transform,background-color] duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none hover:bg-white active:scale-[0.98] ${
                  isScrolled ? "h-7 px-3 text-[11px]" : "h-9 px-3 text-xs sm:px-4"
                }`}
              >
                <span className="sm:hidden">Registrar</span>
                <span className="hidden sm:inline">Registrar Negocio</span>
              </Link>
            </div>
          </div>
        </div>
      </header>
    </div>
  );
}
