/** Upright bars with their value on top. With nothing to show it keeps its labels and baseline, with no marks. */
export function BarColumns({ label, rows }: { label: string; rows: { key: string; label: string; value: number; color?: string }[] }) {
  const most = Math.max(1, ...rows.map((row) => row.value));
  return (
    <ul aria-label={label} className="flex flex-1 items-end justify-around gap-3 pt-4">
      {rows.map((row) => (
        <li key={row.key} className="flex min-w-0 flex-1 flex-col items-center gap-1 text-xs">
          <span className="font-heading text-xl font-semibold">{row.value}</span>
          <span aria-hidden className="w-full max-w-14 rounded-t-lg" style={{ height: `${(row.value / most) * 150}px`, background: row.color ?? "var(--chart-2)" }} />
          <span className="w-full border-t pt-1 text-center">{row.label}</span>
        </li>
      ))}
    </ul>
  );
}

/** A chart with no data yet: the grid and the zero line, and nothing plotted. */
export function EmptyPlot({ label }: { label: string }) {
  return (
    <div role="img" aria-label={label} className="flex h-44 flex-col justify-between text-xs text-muted-foreground">
      <div className="border-t" />
      <div className="border-t" />
      <div className="flex items-end gap-2"><span>0</span><span className="flex-1 border-t border-input" /></div>
    </div>
  );
}
