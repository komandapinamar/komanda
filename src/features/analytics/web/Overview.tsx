"use client";

import { useId, useState } from "react";
import styles from "./Overview.module.css";
import dynamic from "next/dynamic";
import type { DashboardAnalyticsData } from "./analytics-types";

const Map = dynamic(
  () =>
    import("@/features/location/web/LocationMap").then(
      (module) => module.LocationMap,
    ),
  { ssr: false },
);
const ars = new Intl.NumberFormat("es-AR", {
  style: "currency",
  currency: "ARS",
  maximumFractionDigits: 0,
});
const card = "min-w-0 rounded-3xl p-5 sm:p-6";
const title = "mb-4 text-lg font-bold uppercase tracking-tight";

export default function Overview({
  data,
  periodControl,
}: {
  data: DashboardAnalyticsData;
  periodControl: import("react").ReactNode;
}) {
  const { financial, revenueTimeline, peakHoursHeatmap, location } = data;
  const fillId = useId();
  const [selected, setSelected] = useState<string | null>(null);
  const selectedRow =
    revenueTimeline.find((row) => row.bucket === selected) ??
    revenueTimeline.reduce<(typeof revenueTimeline)[number] | undefined>(
      (best, row) =>
        !best || Number(row.revenue) > Number(best.revenue) ? row : best,
      undefined,
    );
  const maximum = Math.max(
    1,
    ...revenueTimeline.map((row) => Number(row.revenue)),
  );
  const days = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
  const counts = days.map(
    (_, index) =>
      peakHoursHeatmap?.cells
        .filter((cell) => cell.dayOfWeek === index)
        .reduce((total, cell) => total + cell.orderCount, 0) ?? 0,
  );
  const peak = Math.max(1, ...counts);
  const hour = peakHoursHeatmap?.busiestHour;
  const queue = data.kitchenDelays?.pendingOrders.length;
  const points = counts
    .map((count, i) => `${i * 49 + 3},${37 - (count / peak) * 32}`)
    .join(" ");
  return (
    <section
      aria-label="Resumen del negocio"
      className={`${styles.board} grid gap-4 text-[#201f21] lg:grid-cols-[1.35fr_1fr]`}
    >
      <article className={card + " bg-[#ff705e]"}>
        <header className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-3xl font-semibold tracking-tight">Facturación</h2>
          {periodControl}
        </header>
        {selectedRow && (
          <p className={styles.readout}>
            {selectedRow.bucket.slice(0, 10)} ·{" "}
            {ars.format(Number(selectedRow.revenue))}
          </p>
        )}
        <div className="grid gap-5 border-t border-black/25 pt-5 sm:grid-cols-[1.4fr_1fr]">
          <div
            className="flex h-44 items-end gap-1 overflow-x-auto"
            aria-label="Ingresos por intervalo"
          >
            {revenueTimeline.length ? (
              revenueTimeline.map((row) => (
                <button
                  type="button"
                  key={row.bucket}
                  className={styles.column}
                  onFocus={() => setSelected(row.bucket)}
                  onMouseEnter={() => setSelected(row.bucket)}
                  onClick={() => setSelected(row.bucket)}
                  data-active={row === selectedRow}
                  aria-label={
                    row.bucket + " · " + ars.format(Number(row.revenue))
                  }
                >
                  <span
                    className={styles.bar}
                    style={{
                      height:
                        Math.max(1, (Number(row.revenue) / maximum) * 100) +
                        "%",
                    }}
                  />
                  <small>
                    {new Intl.DateTimeFormat("es-AR", {
                      timeZone: "UTC",
                      ...(data.dateRange.granularity === "hour"
                        ? { hour: "2-digit" }
                        : { day: "numeric", month: "numeric" }),
                    }).format(new Date(row.bucket))}
                  </small>
                </button>
              ))
            ) : (
              <p className="self-center">Sin ventas en este período.</p>
            )}
          </div>
          <div className="grid gap-3">
            {[
              ["Ingresos", financial.totalRevenue],
              ["Ticket promedio", financial.avgOrderValue],
            ].map(([label, value]) => (
              <div key={label} className="rounded-2xl bg-white/25 p-3">
                <p>{label}</p>
                <strong className="text-2xl">
                  {ars.format(Number(value))}
                </strong>
              </div>
            ))}
          </div>
        </div>
      </article>
      <div className="grid gap-4">
        <article className={card + " bg-[#333133] text-white"}>
          <strong className="mr-3 text-[#ffce65]">Operación</strong>
          {queue === undefined
            ? "Sin datos de cocina"
            : queue + " pedidos en cocina"}
        </article>
        <article className={card + " bg-[#8681ff]"}>
          <h2 className={title}>Demanda semanal</h2>
          <div className="flex justify-between gap-1">
            {days.map((day, i) => (
              <div key={day} className="text-center text-xs">
                {day}
                <strong
                  data-peak={counts[i] > 0 && counts[i] === peak}
                  className="mt-2 grid size-7 place-items-center rounded-full bg-white/80 sm:size-9"
                >
                  {counts[i]}
                </strong>
              </div>
            ))}
          </div>
          <svg
            viewBox="0 0 300 40"
            preserveAspectRatio="none"
            role="img"
            aria-label="Pedidos por día de la semana"
            className="mt-3 h-10 w-full"
          >
            <defs>
              <linearGradient id={fillId} x2="0" y2="1">
                <stop stopColor="#ffab86" stopOpacity=".75" />
                <stop offset="1" stopColor="#ffab86" stopOpacity="0" />
              </linearGradient>
            </defs>
            <polygon
              fill={`url(#${fillId})`}
              points={`3,40 ${points} 297,40`}
            />
            <polyline
              fill="none"
              stroke="#fbb690"
              strokeWidth="2"
              points={points}
            />
            {counts.map((count, i) => (
              <circle
                key={days[i]}
                cx={3 + i * 49}
                cy={37 - (count / peak) * 32}
                r="2.5"
                fill="#ffcfb6"
              />
            ))}
          </svg>
        </article>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <article className={card + " bg-[#bceef6]"}>
          <h2 className={title}>Punto de venta</h2>
          {location ? (
            <>
              <div className="isolate h-36 overflow-hidden rounded-xl">
                <Map position={[location.lat, location.lng]} editable={false} />
              </div>
              <p className="mt-2 text-sm">{location.formattedAddress}</p>
            </>
          ) : (
            <p>Ubicación pendiente de confirmar.</p>
          )}
        </article>
        <article className={card + " bg-[#c2d4c8]"}>
          <h2 className={title}>Hora pico</h2>
          <div
            className={
              styles.clock +
              " relative mx-auto grid size-36 place-items-center rounded-full border-8 border-white/80 bg-white/55"
            }
          >
            {hour != null && (
              <span
                className="absolute bottom-1/2 h-12 w-1 origin-bottom bg-[#e86450]"
                style={{ transform: `rotate(${(hour % 12) * 30}deg)` }}
              />
            )}
            <strong className="absolute bottom-5">
              {hour == null ? "Sin datos" : hour + ":00"}
            </strong>
          </div>
        </article>
      </div>
      <article className={card + " bg-[#343234] text-white"}>
        <h2 className={title}>Resumen operativo</h2>
        <dl className="grid gap-4">
          {[
            ["Pedidos cobrados", financial.paidOrdersCount],
            ["Sesiones del menú", data.dwell.totalSessions],
            ["Conversión", data.dwell.conversionRate + "%"],
          ].map(([label, value]) => (
            <div
              key={label}
              className="flex justify-between border-b border-white/15 pb-2"
            >
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </article>
    </section>
  );
}
