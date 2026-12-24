import Link from "next/link";
import type { ReactNode } from "react";
import { EmptyNote } from "./cards";

/** A short list: a title, a second line and something at the end. */
export function ShortList({ rows, empty }: { rows: { key: string; title: string; note?: string; end?: ReactNode; href?: string }[]; empty: string }) {
  if (rows.length === 0) return <EmptyNote>{empty}</EmptyNote>;
  return (
    <ul className="divide-y">
      {rows.map((row) => (
        <li key={row.key} className="flex items-center justify-between gap-3 py-2.5 text-sm">
          <span className="min-w-0">
            {row.href ? <Link href={row.href} className="font-medium underline-offset-2 hover:underline">{row.title}</Link> : <span className="font-medium">{row.title}</span>}
            {row.note && <span className="block text-xs text-muted-foreground">{row.note}</span>}
          </span>
          {row.end && <span className="whitespace-nowrap">{row.end}</span>}
        </li>
      ))}
    </ul>
  );
}
