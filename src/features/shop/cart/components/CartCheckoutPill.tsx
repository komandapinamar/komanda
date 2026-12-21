import type { MouseEventHandler } from "react";

interface CartCheckoutPillProps {
  testId: string;
  formattedTotal: string;
  onClick?: MouseEventHandler<HTMLButtonElement>;
}

export default function CartCheckoutPill({
  testId,
  formattedTotal,
  onClick,
}: CartCheckoutPillProps) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-label={`Ir al checkout, total $${formattedTotal}`}
      onClick={onClick}
      className="flex shrink-0 cursor-pointer items-center gap-2 rounded-full bg-[#f4f3f1] px-4 py-2 text-sm font-semibold tracking-tight whitespace-nowrap text-[#141416] tabular-nums shadow-sm transition duration-200 hover:bg-white active:scale-[0.98]"
    >
      ${formattedTotal}
      <svg
        className="size-3.5 transition-transform duration-200 group-hover:translate-x-0.5"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M5 12h14M12 5l7 7-7 7" />
      </svg>
    </button>
  );
}
