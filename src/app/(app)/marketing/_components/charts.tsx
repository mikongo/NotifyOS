"use client";

import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { SocialMetrics } from "../_data/connections";
import { CHANNEL_LABELS } from "../_data/summary";

const LINES = ["instagram", "linkedin", "email"] as const;

/** Recharts' accessibility layer lets the arrow keys step through the points. */
export function ViewsChart({ data }: { data: NonNullable<SocialMetrics["viewsByDate"]> }) {
  const shown = LINES.filter((key) => data.some((row) => row[key] !== undefined));
  return (
    <figure>
      <ul className="mb-2 flex justify-end gap-4 text-xs">
        {shown.map((key) => <li key={key} className="flex items-center gap-1.5"><span aria-hidden className="h-1 w-3.5 rounded" style={{ background: `var(--channel-${key})` }} />{CHANNEL_LABELS[key]}</li>)}
      </ul>
      <ResponsiveContainer width="100%" height={260}>
        <LineChart data={data} accessibilityLayer>
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis dataKey="date" tickLine={false} axisLine={false} fontSize={12} />
          <YAxis tickLine={false} axisLine={false} fontSize={12} width={40} />
          <Tooltip />
          {/* A dashed line as well as a colour tells LinkedIn and email apart. */}
          {shown.map((key, index) => <Line key={key} dataKey={key} name={CHANNEL_LABELS[key]} stroke={`var(--channel-${key})`} strokeWidth={2.5} strokeDasharray={["0", "6 3", "2 3"][index]} isAnimationActive={false} />)}
        </LineChart>
      </ResponsiveContainer>
      <figcaption className="sr-only">Views for each channel by date: {data.map((row) => `${row.date}: ${shown.map((key) => `${CHANNEL_LABELS[key]} ${row[key] ?? "no data"}`).join(", ")}`).join("; ")}</figcaption>
    </figure>
  );
}
