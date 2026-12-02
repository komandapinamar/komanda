"use client";

import { useId } from "react";
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis } from "recharts";
import type { DashboardAnalyticsData } from "./analytics-types";

const ars = new Intl.NumberFormat("es-AR", {
  style: "currency",
  currency: "ARS",
  maximumFractionDigits: 0,
});

// ReUI c-chart-4: rounded bars filled with a repeating dotted SVG pattern.
export function RevenuePatternChart({
  rows,
  granularity,
}: {
  rows: DashboardAnalyticsData["revenueTimeline"];
  granularity: DashboardAnalyticsData["dateRange"]["granularity"];
}) {
  const patternId = useId();
  const formatDate = new Intl.DateTimeFormat("es-AR", {
    timeZone: "UTC",
    ...(granularity === "hour"
      ? { hour: "2-digit", minute: "2-digit" }
      : { day: "numeric", month: "numeric" }),
  });
  const data = rows.map((row) => ({
    date: formatDate.format(new Date(row.bucket)),
    amount: Number(row.revenue),
  }));

  return (
    <div
      className="relative z-10 h-[clamp(10rem,20dvh,16rem)] min-w-0 self-center"
      aria-label="Ingresos por intervalo"
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          accessibilityLayer
          data={data}
          margin={{ top: 8, right: 3, left: 3, bottom: 2 }}
        >
          <defs>
            <pattern
              id={patternId}
              width="5"
              height="5"
              patternUnits="userSpaceOnUse"
            >
              <rect width="5" height="5" fill="#e8e9cb" fillOpacity={0.74} />
              <circle
                cx="2.5"
                cy="2.5"
                r="0.85"
                fill="#553b35"
                fillOpacity={0.56}
              />
            </pattern>
          </defs>
          <XAxis
            dataKey="date"
            tickLine={false}
            axisLine={false}
            tickMargin={6}
            minTickGap={8}
            tick={{ fill: "#38201d", fontSize: 10 }}
          />
          <Tooltip
            cursor={{ fill: "#712a2021" }}
            contentStyle={{
              border: 0,
              borderRadius: 10,
              fontSize: 12,
              background: "#fff7ec",
            }}
            formatter={(value) => [ars.format(Number(value)), "Ingresos"]}
          />
          <Bar
            dataKey="amount"
            name="Ingresos"
            fill={`url(#${patternId})`}
            stroke="#eedcbe"
            strokeWidth={1}
            maxBarSize={46}
            radius={[6, 6, 6, 6]}
            isAnimationActive={false}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
