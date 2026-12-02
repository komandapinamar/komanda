"use client";

import { useState, type CSSProperties, type KeyboardEvent } from "react";
import type { DashboardAnalyticsData } from "./analytics-types";
import { formatAmount } from "./overview/shared";
import styles from "./overview/RevenueCard.module.css";

type Timeline = DashboardAnalyticsData["revenueTimeline"];
type DateRange = DashboardAnalyticsData["dateRange"];

const dayLength = 86_400_000;
const weekday = new Intl.DateTimeFormat("es-AR", { timeZone: "UTC", weekday: "short" });
const day = new Intl.DateTimeFormat("es-AR", { timeZone: "UTC", day: "numeric", month: "numeric" });
const hour = new Intl.DateTimeFormat("es-AR", { timeZone: "UTC", hour: "2-digit", minute: "2-digit" });
const fullDate = new Intl.DateTimeFormat("es-AR", { timeZone: "UTC", dateStyle: "full" });

function fillDailyBuckets(rows: Timeline, { from, to, granularity }: DateRange): Timeline {
  if (granularity !== "day") return rows;

  // Match the UTC day boundaries used by the revenue timeline.
  const firstDay = Math.floor(Date.parse(from) / dayLength);
  const lastDay = Math.floor(Date.parse(to) / dayLength);
  const days = lastDay - firstDay + 1;
  if (!Number.isFinite(days) || days < 1) return rows;

  const rowsByDay = new Map(rows.map((row) => [
    Math.floor(Date.parse(row.bucket) / dayLength),
    row,
  ]));
  return Array.from({ length: days }, (_, index) => {
    const date = firstDay + index;
    return rowsByDay.get(date) ?? {
      bucket: new Date(date * dayLength).toISOString(),
      revenue: "0",
      ordersCount: 0,
    };
  });
}

export function RevenuePatternChart({ rows, dateRange }: { rows: Timeline; dateRange: DateRange }) {
  const buckets = fillDailyBuckets(rows, dateRange);
  const weekly = dateRange.granularity === "day" && buckets.length <= 8;
  const amounts = buckets.map(({ revenue }) => Number(revenue));
  const peak = Math.max(0, ...amounts);
  const [selected, setSelected] = useState(weekly ? Math.max(0, amounts.indexOf(peak)) : 0);
  const [hovered, setHovered] = useState<number | null>(null);
  const active = hovered ?? selected;

  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const destination = {
      ArrowLeft: index - 1,
      ArrowRight: index + 1,
      Home: 0,
      End: buckets.length - 1,
    }[event.key];
    if (destination === undefined) return;

    event.preventDefault();
    const target = Math.max(0, Math.min(destination, buckets.length - 1));
    setHovered(null);
    const button = event.currentTarget.parentElement?.children[target];
    if (button instanceof HTMLButtonElement) button.focus();
  }

  return (
    <div className={styles.chartScroll} onPointerLeave={() => setHovered(null)}>
      <div
        className={styles.chart}
        role="group"
        aria-label="Ingresos por intervalo"
        data-weekly={weekly}
        style={{ "--bucket-count": buckets.length } as CSSProperties}
      >
        {buckets.map(({ bucket, revenue }, index) => {
          const date = new Date(bucket);
          const isHourly = dateRange.granularity === "hour";
          const label = (isHourly ? hour : weekly ? weekday : day).format(date);
          const dateLabel = isHourly ? `${fullDate.format(date)}, ${label}` : fullDate.format(date);
          const amount = formatAmount(revenue);
          const height = peak && amounts[index] > 0 ? 12 + (amounts[index] / peak) * 60 : 0;
          return (
            <button
              key={bucket}
              type="button"
              className={styles.bucket}
              data-active={active === index}
              aria-pressed={selected === index}
              aria-label={`${dateLabel}: ${amount}`}
              tabIndex={selected === index ? 0 : -1}
              onKeyDown={(event) => navigate(event, index)}
              onFocus={() => setSelected(index)}
              onClick={() => setSelected(index)}
              onPointerEnter={(event) => {
                if (event.pointerType === "mouse") setHovered(index);
              }}
            >
              <span className={styles.plot} style={{ "--bar-height": `${height}%` } as CSSProperties} aria-hidden="true">
                <span className={styles.track} />
                {height > 0 && <span className={styles.bar} />}
                {active === index && <span className={styles.tooltip}>{amount}</span>}
              </span>
              <span className={styles.bucketLabel} aria-hidden="true">{label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
