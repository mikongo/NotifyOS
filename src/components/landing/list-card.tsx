import Link from "next/link";
import type { ReactNode } from "react";
import { EmptyNote } from "./cards";

const MARKS = ["bg-tone-1 text-tone-1-text", "bg-tone-2 text-tone-2-text", "bg-tone-4 text-tone-4-text", "bg-tone-3 text-tone-3-text"];

/** A short list: a title, a second line and something at the end. */
export function ShortList({ rows, empty }: { rows: { key: string; title: string; note?: string; end?: ReactNode; href?: string; mark?: boolean }[]; empty: string }) {
  if (rows.length === 0) return <EmptyNote>{empty}</EmptyNote>;
  return (
    <ul className="divide-y">
      {rows.map((row, index) => (
        <li key={row.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm sm:flex-nowrap">
          {row.mark && <span aria-hidden className={`flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${MARKS[index % MARKS.length]}`}>{row.title.slice(0, 2).toUpperCase()}</span>}
          <span className="min-w-0 flex-1 basis-32">
            {row.href ? <Link href={row.href} className="font-medium underline-offset-2 hover:underline">{row.title}</Link> : <span className="font-medium">{row.title}</span>}
            {row.note && <span className="block text-xs text-muted-foreground">{row.note}</span>}
          </span>
          {row.end && <span className="ml-auto whitespace-nowrap">{row.end}</span>}
        </li>
      ))}
    </ul>
  );
}
