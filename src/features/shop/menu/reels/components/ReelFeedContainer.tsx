import type { ReactEventHandler, ReactNode } from "react";

export interface ReelFeedContainerProps {
  children: ReactNode;
  className?: string;
  onUserScroll?: ReactEventHandler<HTMLDivElement>;
}

// WebKit can keep the old pixel offset after rotation, landing on another item.
// Remember the closest snap point while the viewport height is stable.
function preserveReelOnResize(feed: HTMLDivElement | null) {
  if (!feed || typeof ResizeObserver === "undefined") return;
  let height = feed.clientHeight;
  let index = 0;
  const remember = () => {
    if (height > 0 && feed.clientHeight === height) {
      index = Math.max(0, Math.round(feed.scrollTop / height));
    }
  };
  remember();

  const observer = new ResizeObserver(() => {
    if (!feed.clientHeight || feed.clientHeight === height) return;
    height = feed.clientHeight;
    const item = feed.children[index];
    if (item instanceof HTMLElement) feed.scrollTop = item.offsetTop;
  });
  observer.observe(feed);
  feed.addEventListener("scroll", remember, { passive: true });
  return () => {
    observer.disconnect();
    feed.removeEventListener("scroll", remember);
  };
}

export default function ReelFeedContainer({
  children,
  className = "",
  onUserScroll,
}: ReelFeedContainerProps) {
  return (
    <div
      ref={preserveReelOnResize}
      onPointerDown={onUserScroll}
      onWheel={onUserScroll}
      onKeyDown={onUserScroll}
      data-testid="reel-feed-container"
      className={`liquid-prism-ring relative flex h-full w-full min-w-0 flex-col overflow-x-hidden overflow-y-scroll overscroll-contain bg-[#141416] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${className}`}
      style={{ scrollSnapType: "y mandatory" }}
    >
      {children}
    </div>
  );
}
