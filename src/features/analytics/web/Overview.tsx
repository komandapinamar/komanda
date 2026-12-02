"use client";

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
  return (
    <section
      aria-label="Resumen del negocio"
      className="grid gap-4 text-[#201f21] lg:grid-cols-[1.35fr_1fr]"
    >
      <article className={card + " bg-[#ff705e]"}>
        <header className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-3xl font-semibold tracking-tight">Facturación</h2>
          {periodControl}
        </header>
        <div className="grid gap-5 border-t border-black/25 pt-5 sm:grid-cols-[1.4fr_1fr]">
          <div
            className="flex h-44 items-end gap-1 overflow-x-auto"
            aria-label="Ingresos por intervalo"
          >
            {revenueTimeline.length ? (
              revenueTimeline.map((row) => (
                <div
                  key={row.bucket}
                  tabIndex={0}
                  title={row.bucket + " · " + ars.format(Number(row.revenue))}
                  aria-label={
                    row.bucket + " · " + ars.format(Number(row.revenue))
                  }
                  className="min-w-2 flex-1 rounded-t-md bg-[#e1ddbf]"
                  style={{
                    height:
                      Math.max(1, (Number(row.revenue) / maximum) * 100) + "%",
                  }}
                />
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
                <strong className="mt-2 grid size-7 place-items-center rounded-full bg-white/80 sm:size-9">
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
            <polyline
              fill="none"
              stroke="#523284"
              strokeWidth="2"
              points={counts
                .map((n, i) => i * 49 + 3 + "," + (37 - (n / peak) * 32))
                .join(" ")}
            />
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
          <div className="relative mx-auto grid size-36 place-items-center rounded-full border-8 border-white/80 bg-white/55">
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
