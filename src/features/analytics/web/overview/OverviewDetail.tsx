import type { OverviewData } from "./shared";
import type { RefObject } from "react";
import { RiCloseLine } from "@remixicon/react";
import {
  type CardKey,
  cardTitles,
  title,
  ranges,
  formatAmount,
  EmptyMetric,
  days,
  Map,
} from "./shared";
import styles from "../Overview.module.css";
export function OverviewDetail({
  dialog,
  detail,
  data,
  range,
  counts,
  hour,
}: {
  dialog: RefObject<HTMLDialogElement | null>;
  detail: CardKey;
  data: OverviewData;
  range: number;
  counts: number[];
  hour: number | null | undefined;
}) {
  const { financial, revenueTimeline, peakHoursHeatmap, location } = data;
  return (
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
                <Map position={[location.lat, location.lng]} editable={false} />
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
                      .reduce((total, cell) => total + cell.orderCount, 0) ?? 0;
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
  );
}
