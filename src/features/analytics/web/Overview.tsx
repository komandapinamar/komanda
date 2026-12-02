"use client";

import { useRef, useState } from "react";
import {
  RiArrowRightUpLine,
  RiCloseLine,
  RiLayoutGrid2Fill,
  RiAlarmWarningFill,
} from "@remixicon/react";
import { RevenuePatternChart } from "./RevenuePatternChart";
import { WeeklyDemandChart } from "./WeeklyDemandChart";
import cardStyles from "@/styles/backoffice-card.module.css";
import { fetchDashboardAnalytics } from "./analytics-http";
import { BackofficeSkeleton } from "@/features/tenancy/web/BackofficeSkeleton";
import styles from "./Overview.module.css";
import { BackofficeChatPreview } from "./BackofficeChatPreview";
import dynamic from "next/dynamic";
import type { DashboardAnalyticsData } from "./analytics-types";

const Map = dynamic(
  () =>
    import("@/features/location/web/LocationMap").then(
      (module) => module.LocationMap,
    ),
  { ssr: false, loading: () => <BackofficeSkeleton variant="chart" /> },
);
const ars = new Intl.NumberFormat("es-AR", {
  style: "currency",
  currency: "ARS",
  maximumFractionDigits: 0,
});
const card = `relative min-w-0 p-5 sm:p-6 ${cardStyles.surface}`;
const title = "text-2xl font-semibold tracking-tight xl:text-3xl";
const ranges = [
  { days: 7, label: "Últimos 7 días" },
  { days: 14, label: "Últimos 14 días" },
  { days: 30, label: "Últimos 30 días" },
  { days: 90, label: "Últimos 90 días" },
];
type CardKey = "revenue" | "demand" | "location" | "peak";
const cardTitles: Record<CardKey, string> = {
  revenue: "Facturación",
  demand: "Demanda semanal",
  location: "Punto de venta",
  peak: "Hora pico",
};
const formatAmount = (amount: string) => ars.format(Number(amount));

function EmptyMetric({ children }: { children: string }) {
  return (
    <p className={styles.emptyMetric}>
      <span>{children}</span>
    </p>
  );
}

export default function Overview({
  data: initialData,
  tenantId,
  businessName,
}: {
  data: Pick<
    DashboardAnalyticsData,
    | "dateRange"
    | "revenueTimeline"
    | "peakHoursHeatmap"
    | "location"
    | "kitchenDelays"
  > & {
    financial: Pick<
      DashboardAnalyticsData["financial"],
      "totalRevenue" | "avgOrderValue"
    >;
  };
  tenantId: string;
  businessName: string;
}) {
  const [data, setData] = useState(initialData);
  const [mapLabel, setMapLabel] = useState("locality");
  const [range, setRange] = useState(7);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const [detail, setDetail] = useState<CardKey>("revenue");

  async function changeRange(days: number) {
    setLoading(true);
    setError(false);
    const to = new Date();
    const from = new Date(to.getTime() - days * 86_400_000);
    try {
      const next = await fetchDashboardAnalytics({
        tenantId,
        from: from.toISOString(),
        to: to.toISOString(),
        granularity: "day",
      });
      setData(next);
      setRange(days);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  function openDetail(key: CardKey) {
    setDetail(key);
    dialog.current?.showModal();
  }

  function cardHeading(key: CardKey) {
    return (
      <h2 className={title}>
        <button
          type="button"
          onClick={() => openDetail(key)}
          className={`${styles.cardTrigger} flex items-center gap-2 text-left hover:underline underline-offset-4`}
        >
          {key === "revenue" && (
            <span className={styles.revenueIcon}>
              <RiLayoutGrid2Fill size={23} aria-hidden />
            </span>
          )}
          {cardTitles[key]}
          <RiArrowRightUpLine size={18} className="shrink-0" aria-hidden />
        </button>
      </h2>
    );
  }
  const { financial, revenueTimeline, peakHoursHeatmap, location } = data;
  const days = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
  const counts = days.map(
    (_, index) =>
      peakHoursHeatmap?.cells
        .filter((cell) => cell.dayOfWeek === index)
        .reduce((total, cell) => total + cell.orderCount, 0) ?? 0,
  );
  const addressParts =
    location?.formattedAddress
      ?.split(",")
      .map((part) => part.trim())
      .filter(Boolean) ?? [];
  // Photon orders locality, region and country at the end of a complete address.
  const locality =
    addressParts.length >= 4
      ? [addressParts.at(-3), addressParts.at(-1)].join(", ")
      : (location?.formattedAddress ?? undefined);
  const peak = Math.max(1, ...counts);
  const hasDemand = counts.some((count) => count > 0);
  const hour = hasDemand ? peakHoursHeatmap?.busiestHour : null;
  const queue = data.kitchenDelays?.pendingOrders.length;
  const demandData = days.map((day, index) => ({ day, orders: counts[index] }));
  return (
    <section
      aria-busy={loading}
      aria-label="Resumen del negocio"
      className={`${styles.board} grid gap-4 text-[#201f21]`}
    >
      <article
        className={`${card} ${styles.revenueCard} flex flex-col bg-[#ff705e]`}
      >
        <header className="mb-4 flex flex-wrap items-center justify-between gap-2">
          {cardHeading("revenue")}
          <select
            aria-label="Rango de facturación"
            value={range}
            disabled={loading}
            onChange={(event) => void changeRange(Number(event.target.value))}
            className="relative z-10 rounded-full px-3 py-2 text-base"
          >
            {ranges.map((option) => (
              <option key={option.days} value={option.days}>
                {option.label}
              </option>
            ))}
          </select>
        </header>
        {error && (
          <p role="alert" className="mb-2 text-sm">
            No se pudo actualizar el rango.
          </p>
        )}
        {loading ? (
          <BackofficeSkeleton variant="chart" />
        ) : (
          <div
            className={`${styles.revenueBars} grid flex-1 gap-4 border-t border-black/25 pt-4`}
          >
            {revenueTimeline.length ? (
              <RevenuePatternChart
                rows={revenueTimeline}
                granularity={data.dateRange.granularity}
              />
            ) : (
              <EmptyMetric>Sin ventas en este período.</EmptyMetric>
            )}
            <div className="grid gap-3">
              {[
                ["Ingresos", financial.totalRevenue],
                ["Ticket promedio", financial.avgOrderValue],
              ].map(([label, value]) => (
                <div
                  key={label}
                  className={`${cardStyles.compact} flex flex-col justify-center bg-white/25 p-3`}
                >
                  <p>{label}</p>
                  <strong className="block text-center text-2xl [overflow-wrap:anywhere]">
                    {formatAmount(value)}
                  </strong>
                </div>
              ))}
            </div>
          </div>
        )}
      </article>
      <div className="grid gap-4">
        <article
          className={`${styles.operation} ${cardStyles.surface} bg-[#333133] text-white`}
        >
          <span className={styles.operationIcon}>
            <RiAlarmWarningFill size={22} aria-hidden />
          </span>
          <div>
            <h2 className="font-semibold">Operación</h2>
            <p className="text-sm text-white/75">
              {queue === undefined
                ? "Sin datos de cocina"
                : queue + " pedidos en cocina"}
            </p>
          </div>
        </article>
        <article className={card + " flex flex-col bg-[#8681ff] text-white"}>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            {cardHeading("demand")}
            <span className={styles.period}>{range} días</span>
          </div>
          {loading ? (
            <BackofficeSkeleton variant="chart" />
          ) : hasDemand ? (
            <>
              <div className={styles.demandDays}>
                {days.map((day, i) => (
                  <div key={day} className={styles.demandDay}>
                    {day}
                    <strong
                      data-peak={counts[i] > 0 && counts[i] === peak}
                      className={styles.demandBadge}
                      data-empty={counts[i] === 0}
                      title={`${counts[i]} pedidos`}
                    >
                      {Math.round((counts[i] / peak) * 100)}%
                    </strong>
                  </div>
                ))}
              </div>
              <WeeklyDemandChart data={demandData} />
              <p className={styles.legend}>
                <span /> Pedidos respecto del día pico
              </p>
            </>
          ) : (
            <EmptyMetric>Sin pedidos en este período.</EmptyMetric>
          )}
        </article>
      </div>
      <div className={`${styles.locationAndPeak} grid gap-4`}>
        <article
          className={card + " isolate min-h-64 overflow-hidden bg-[#bceef6]"}
        >
          {location && (
            <div className={`${styles.map} ${styles.mapPreview}`}>
              <Map
                position={[location.lat, location.lng]}
                editable={false}
                previewLabel={{ name: businessName, locality: mapLabel === "address" ? location.formattedAddress ?? undefined : locality }}
              />
            </div>
          )}
          <div className={styles.mapHeading}>
            <h2 className={title}>{cardTitles.location}</h2>
            <div className={styles.mapTools}>
              <span>Local principal</span>
              <button type="button" aria-label="Ampliar punto de venta" onClick={() => openDetail("location")}>
                <RiArrowRightUpLine size={18} aria-hidden />
              </button>
              {location && <select aria-label="Información del pin" value={mapLabel} onChange={(event) => setMapLabel(event.target.value)}>
                <option value="locality">Localidad</option>
                <option value="address">Dirección</option>
              </select>}
            </div>
          </div>
          {!location && (
            <p className="mt-3">Ubicación pendiente de confirmar.</p>
          )}
        </article>
        <article className={card + " bg-[#c2d4c8]"}>
          <div className="mb-4">{cardHeading("peak")}</div>
          <div className={styles.clockWrap}>
            <div
              className={styles.clock}
              role="img"
              data-idle={hour == null || loading}
              aria-label={
                hour == null
                  ? "Sin hora pico registrada"
                  : `Hora pico: ${hour}:00`
              }
            >
              <span className={styles.clockCrown} aria-hidden />
              <span
                className={styles.clockPusher}
                data-side="left"
                aria-hidden
              />
              <span
                className={styles.clockPusher}
                data-side="right"
                aria-hidden
              />
              <svg
                className={styles.clockFace}
                viewBox="0 0 320 320"
                width="320"
                height="320"
                aria-hidden="true"
                shapeRendering="geometricPrecision"
              >
                <circle
                  cx="160"
                  cy="160"
                  r="158"
                  fill="#f7faf8"
                  stroke="#ffffff"
                  strokeWidth="3"
                />
                {Array.from({ length: 120 }, (_, index) => {
                  const major = index % 10 === 0;
                  return (
                    <line
                      key={index}
                      x1="160"
                      x2="160"
                      y1="8"
                      y2={major ? "20" : "13"}
                      transform={`rotate(${index * 3} 160 160)`}
                      stroke={major ? "#61756b" : "#b8c8c0"}
                      strokeWidth={major ? "1.6" : "0.8"}
                      strokeLinecap="round"
                    />
                  );
                })}
                <circle
                  cx="160"
                  cy="160"
                  r="105"
                  fill="none"
                  stroke="#dde5df"
                  strokeWidth="1"
                />
              </svg>
              <span className={styles.clockArc} aria-hidden />
              <span
                className={`${styles.clockHand} ${styles.clockMinuteHand}`}
                style={{ transform: `rotate(${hour == null ? 55 : 0}deg)` }}
                aria-hidden
              />
              <span
                className={`${styles.clockHand} ${styles.clockHourHand}`}
                style={{
                  transform: `rotate(${hour == null ? -60 : (hour % 12) * 30}deg)`,
                }}
                aria-hidden
              />
              <span className={styles.clockCenter} aria-hidden />
              <div aria-hidden="true">
                {Array.from({ length: 12 }, (_, index) => {
                  const angle = (index * Math.PI) / 6;
                  return (
                    <span
                      key={index}
                      className={styles.clockNumber}
                      style={{
                        left: `${50 + 42 * Math.sin(angle)}%`,
                        top: `${50 - 42 * Math.cos(angle)}%`,
                      }}
                    >
                      {index || 12}
                    </span>
                  );
                })}
              </div>
            </div>
          </div>
          {loading ? (
            <span
              role="status"
              aria-label="Cargando hora pico"
              className="ml-auto block h-4 w-20 rounded-full bg-black/10 motion-safe:animate-pulse"
            />
          ) : (
            <p className={styles.clockCaption} data-empty={hour == null}>
              <span>Hora pico</span>
              <strong>
                {hour == null ? "Sin datos en este período" : `${hour}:00`}
              </strong>
            </p>
          )}
        </article>
      </div>
      <BackofficeChatPreview />
      <dialog
        ref={dialog}
        className={styles.detail}
        aria-labelledby="overview-card-title"
        onClick={(event) => {
          if (event.target === event.currentTarget) event.currentTarget.close();
        }}
      >
        <div className="p-5 sm:p-7">
          <header className="mb-5 flex items-center justify-between gap-3">
            <h2 id="overview-card-title" className={title}>
              {cardTitles[detail]}
            </h2>
            <form method="dialog">
              <button
                type="submit"
                aria-label="Cerrar detalle"
                className="grid size-9 place-items-center rounded-full bg-white/10 hover:bg-white/20"
              >
                <RiCloseLine size={20} aria-hidden />
              </button>
            </form>
          </header>
          {detail === "revenue" && (
            <>
              <p className="mb-4 text-white/75">
                {ranges.find((option) => option.days === range)?.label} · Total{" "}
                {formatAmount(financial.totalRevenue)} · Ticket promedio{" "}
                {formatAmount(financial.avgOrderValue)}
              </p>
              {revenueTimeline.length ? (
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr>
                      <th>Fecha</th>
                      <th>Pedidos</th>
                      <th className="text-right">Ingresos</th>
                    </tr>
                  </thead>
                  <tbody>
                    {revenueTimeline.map((row) => (
                      <tr key={row.bucket} className="border-t border-white/15">
                        <td className="py-2">{row.bucket.slice(0, 10)}</td>
                        <td>{row.ordersCount}</td>
                        <td className="text-right">
                          {formatAmount(row.revenue)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <EmptyMetric>Sin ventas en este período.</EmptyMetric>
              )}
            </>
          )}
          {detail === "demand" && (
            <dl className="grid gap-3">
              {days.map((day, index) => (
                <div
                  className="flex justify-between border-b border-white/15 pb-2"
                  key={day}
                >
                  <dt>{day}</dt>
                  <dd>{counts[index]} pedidos</dd>
                </div>
              ))}
            </dl>
          )}
          {detail === "location" &&
            (location ? (
              <>
                <p className="mb-3">
                  {location.formattedAddress ?? "Ubicación confirmada"}
                </p>
                <div
                  className={`${styles.map} relative mb-3 min-h-64 overflow-hidden rounded-xl`}
                >
                  <Map
                    position={[location.lat, location.lng]}
                    editable={false}
                  />
                </div>
                <a
                  href={`https://www.openstreetmap.org/?mlat=${location.lat}&mlon=${location.lng}#map=17/${location.lat}/${location.lng}`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-accent-300 underline"
                >
                  Abrir mapa completo
                </a>
              </>
            ) : (
              <p>Ubicación pendiente de confirmar.</p>
            ))}
          {detail === "peak" &&
            (hour != null ? (
              <>
                <p className="mb-3">
                  Mayor actividad a las {hour}:00
                  {peakHoursHeatmap?.busiestDay
                    ? `, el ${peakHoursHeatmap.busiestDay.toLowerCase()}`
                    : ""}
                  .
                </p>
                <p className="mb-3 text-white/75">
                  Hasta {peakHoursHeatmap?.maxOrdersInSlot} pedidos en un
                  intervalo.
                </p>
                <dl className="grid gap-2">
                  {Array.from({ length: 24 }, (_, slot) => {
                    const orders =
                      peakHoursHeatmap?.cells
                        .filter((cell) => cell.hour === slot)
                        .reduce((total, cell) => total + cell.orderCount, 0) ??
                      0;
                    return orders ? (
                      <div
                        key={slot}
                        className="flex justify-between border-b border-white/15 pb-1"
                      >
                        <dt>{slot}:00</dt>
                        <dd>{orders} pedidos</dd>
                      </div>
                    ) : null;
                  })}
                </dl>
              </>
            ) : (
              <EmptyMetric>Sin hora pico en este período.</EmptyMetric>
            ))}
        </div>
      </dialog>
    </section>
  );
}
