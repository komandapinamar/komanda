import cardStyles from "@/styles/backoffice-card.module.css";

export function BackofficeSkeleton({
  variant = "dashboard",
}: {
  variant?: "dashboard" | "list" | "chart";
}) {
  const pulse =
    "motion-safe:animate-pulse rounded-lg bg-current opacity-[0.12]";
  return (
    <div
      role="status"
      aria-label="Cargando"
      className={
        variant === "dashboard"
          ? "grid gap-4 p-4 lg:grid-cols-[1.36fr_1fr] sm:p-6"
          : "grid gap-3"
      }
    >
      {variant === "dashboard" ? (
        <>
          <div className={pulse + ` min-h-64 ${cardStyles.surface}`} />
          <div className="grid grid-rows-[4rem_1fr] gap-4">
            <div className={`${pulse} ${cardStyles.surface}`} />
            <div className={pulse + ` min-h-44 ${cardStyles.surface}`} />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className={pulse + ` min-h-56 ${cardStyles.surface}`} />
            <div className={pulse + ` min-h-56 ${cardStyles.surface}`} />
          </div>
          <div className={pulse + ` min-h-56 ${cardStyles.surface}`} />
        </>
      ) : (
        <>
          <div className={pulse + (variant === "chart" ? " h-32" : " h-8")} />
          <div className={pulse + " h-8 w-4/5"} />
          <div className={pulse + " h-8 w-3/5"} />
        </>
      )}
    </div>
  );
}
