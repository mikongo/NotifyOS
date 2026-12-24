import { EmptyNote } from "./cards";

/** Named rows with a bar each. `share` is 0 to 1. */
export function ProgressList({ rows, empty }: { rows: { key: string; label: string; value: string; share: number }[]; empty: string }) {
  if (rows.length === 0) return <EmptyNote>{empty}</EmptyNote>;
  return (
    <ul className="space-y-3.5">
      {rows.map((row) => (
        <li key={row.key}>
          <div className="mb-1 flex justify-between gap-3 text-sm"><span className="truncate font-medium">{row.label}</span><span className="whitespace-nowrap">{row.value}</span></div>
          <div aria-hidden className="h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-link" style={{ width: `${Math.min(1, Math.max(0, row.share)) * 100}%` }} /></div>
        </li>
      ))}
    </ul>
  );
}
