/** A ring with its total in the middle and a written legend, so it never relies on colour alone. Empty, it is a plain ring. */
export function RingChart({ rows, total, caption }: { rows: { key: string; label: string; value: number; color: string; shown?: string }[]; total: string; caption: string }) {
  const sum = rows.reduce((all, row) => all + row.value, 0);
  let start = 0;
  const stops = sum === 0 ? ["var(--muted) 0 100%"] : rows.map((row) => {
    const from = start;
    start += (row.value / sum) * 100;
    return `${row.color} ${from}% ${start}%`;
  });
  return (
    <div className="flex flex-1 flex-wrap items-center justify-center gap-5">
      <div className="relative flex size-32 items-center justify-center">
        <div aria-hidden className="absolute inset-0 rounded-full" style={{ background: `conic-gradient(${stops.join(",")})`, mask: "radial-gradient(circle, transparent 58%, #000 59%)" }} />
        <p className="text-center"><span className="block font-heading text-xl font-semibold">{total}</span><span className="text-xs text-muted-foreground">{caption}</span></p>
      </div>
      {rows.length > 0 && (
        <ul className="space-y-1.5 text-sm">
          {rows.map((row) => <li key={row.key} className="flex items-center gap-2"><span aria-hidden className="size-2.5 rounded-sm" style={{ background: row.color }} />{row.label} <strong>{row.shown ?? row.value}</strong></li>)}
        </ul>
      )}
    </div>
  );
}
