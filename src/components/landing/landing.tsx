import Link from "next/link";
import type { ReactNode } from "react";
import { BarColumns } from "./bar-chart";
import { MetricCard, Panel } from "./cards";
import { RingChart } from "./ring-chart";

/** The line under a section title, with the section's main button beside it. */
export function LandingLine({ line, children }: { line: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-muted-foreground">{line}</p>
      {children}
    </div>
  );
}

type Card = { label: string; value: ReactNode; note?: string; href?: string };

/** The four top cards, always in the same order of colours. */
export function TopCards({ cards }: { cards: Card[] }) {
  return (
    <div className="grid grid-cols-2 gap-2.5 sm:gap-[14px] xl:grid-cols-4">
      {cards.map((card, index) => {
        const tone = (index + 1) as 1 | 2 | 3 | 4;
        const body = <MetricCard tone={tone} label={card.label} value={card.value} note={card.note} />;
        return card.href
          ? <Link key={card.label} href={card.href} className="rounded-panel focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">{body}</Link>
          : <div key={card.label}>{body}</div>;
      })}
    </div>
  );
}

/** Columns over time, with the latest one picked out. */
export function ChartPanel({ title, rows, note }: { title: string; rows: { label: string; value: number; shown?: string; target?: number | null }[]; note?: string }) {
  return (
    <Panel title={title} className="lg:col-span-2" aside={note ? <p className="text-xs text-muted-foreground">{note}</p> : undefined}>
      <BarColumns label={title} rows={rows.map((row, index) => ({ ...row, key: row.label, color: index === rows.length - 1 ? "var(--tone-2)" : "var(--tone-3-dot)" }))} />
    </Panel>
  );
}

const SLICES = ["var(--slice-1)", "var(--slice-2)", "var(--slice-3)", "var(--slice-4)"];

export function RingPanel({ title, rows, total, caption, empty }: { title: string; rows: { label: string; value: number; shown?: string }[]; total: string; caption: string; empty: string }) {
  const marked = rows.filter((row) => row.value > 0);
  return (
    <Panel title={title}>
      <RingChart total={total} caption={caption} rows={marked.map((row, index) => ({ ...row, key: row.label, color: SLICES[index % SLICES.length] }))} />
      {marked.length === 0 && <p className="mt-2 text-center text-xs text-muted-foreground">{empty}</p>}
    </Panel>
  );
}

/** The mint card beside the main chart. */
export const MINT = "border-0 bg-tone-3 text-tone-3-text";

/** A row of two thirds and one third. */
export function Row({ children }: { children: ReactNode }) {
  return <div className="grid gap-[14px] lg:grid-cols-3">{children}</div>;
}
