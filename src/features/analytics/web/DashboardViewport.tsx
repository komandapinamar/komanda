"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import styles from "./DashboardViewport.module.css";

export function DashboardViewport({
  children,
  compact = false,
}: {
  children: ReactNode;
  compact?: boolean;
}) {
  const frame = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const viewport = frame.current;
    const content = canvas.current;
    if (!viewport || !content) return;

    function fit() {
      if (
        !viewport ||
        !content ||
        !content.offsetWidth ||
        !content.offsetHeight
      )
        return;
      viewport.style.setProperty(
        "--dashboard-frame-height",
        `${viewport.clientHeight}px`,
      );
      content.style.removeProperty("width");
      let scale = Math.min(
        1,
        viewport.clientWidth / content.offsetWidth,
        viewport.clientHeight / content.offsetHeight,
      );
      if (scale <= 0) return;
      // Recover the horizontal space left by height-limited scaling.
      for (let pass = 0; pass < 4; pass++) {
        content.style.width = viewport.clientWidth / scale + "px";
        const next = Math.min(
          scale,
          viewport.clientHeight / content.offsetHeight,
        );
        if (next === scale) break;
        scale = next;
      }
      content.style.setProperty("--dashboard-scale", String(scale));
    }

    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(viewport);
    observer.observe(content);
    return () => observer.disconnect();
  }, []);

  return (
    <main ref={frame} data-dashboard-viewport className={styles.frame}>
      <div ref={canvas} data-compact={compact} className={styles.canvas}>
        {children}
      </div>
    </main>
  );
}
