"use client";

import { useId } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
} from "recharts";

const coral = "#f49a7b";

// ReUI c-chart-16: natural area curve with independent glow filters for the line and markers.
export function WeeklyDemandChart({
  data,
}: {
  data: { day: string; orders: number }[];
}) {
  const id = useId();
  const fill = `${id}-fill`;
  const lineGlow = `${id}-line`;
  const dotGlow = `${id}-dot`;
  return (
    <div
      className="relative z-10 mt-3 h-36 w-full min-w-0 shrink-0"
      aria-label="Pedidos por día de la semana"
    >
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart
          accessibilityLayer
          data={data}
          margin={{ top: 16, right: 14, bottom: 14, left: 14 }}
        >
          <defs>
            <linearGradient id={fill} x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="5%" stopColor={coral} stopOpacity={0.52} />
              <stop offset="95%" stopColor={coral} stopOpacity={0} />
            </linearGradient>
            <filter id={dotGlow} x="-65%" y="-65%" width="230%" height="230%">
              <feGaussianBlur stdDeviation="1.4" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
            <filter id={lineGlow} x="-10%" y="-45%" width="120%" height="190%">
              <feGaussianBlur stdDeviation="4" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>
          <CartesianGrid
            vertical={false}
            stroke="#ced0ff"
            strokeOpacity={0.4}
            strokeDasharray="2 4"
          />
          <XAxis dataKey="day" hide />
          <Tooltip
            cursor={false}
            contentStyle={{
              border: 0,
              borderRadius: 8,
              color: "#202023",
              fontSize: 12,
            }}
            formatter={(value) => [
              Number(value).toLocaleString("es-AR"),
              "Pedidos",
            ]}
          />
          <Area
            dataKey="orders"
            type="monotone"
            fill={`url(#${fill})`}
            stroke={coral}
            strokeWidth={2}
            filter={`url(#${lineGlow})`}
            dot={{
              r: 3,
              fill: coral,
              stroke: "#7777ea",
              strokeWidth: 1.3,
              filter: `url(#${dotGlow})`,
            }}
            activeDot={{
              r: 4.5,
              fill: coral,
              stroke: "#e4e3ff",
              strokeWidth: 2,
            }}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
