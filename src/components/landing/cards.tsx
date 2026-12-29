import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** A white card with a title. Chart cards, list cards and progress lists all sit in one. */
export function Panel({ title, aside, className, children }: { title: string; aside?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className={cn("flex min-w-0 flex-col rounded-panel border bg-card p-4 sm:p-5", className)}>
      <div className="mb-3 flex items-center justify-between gap-2"><h2 className="text-base font-semibold">{title}</h2>{aside}</div>
      {children}
    </section>
  );
}

/** A short line under an empty chart or list, with a way to fix it for those who can. */
export function EmptyNote({ children, canConnect = false }: { children: ReactNode; canConnect?: boolean }) {
  return (
    <p className="mt-2 text-center text-xs text-muted-foreground">
      {children}
      {canConnect && <> <Link href="/admin/integrations" className="text-link underline underline-offset-2">Open Integrations</Link></>}
    </p>
  );
}

const TONES = {
  1: ["bg-tone-1 text-tone-1-text", "bg-tone-1-dot"],
  2: ["bg-tone-2 text-tone-2-text", "bg-tone-2-dot"],
  3: ["bg-tone-3 text-tone-3-text", "bg-tone-3-dot"],
  4: ["bg-tone-4 text-tone-4-text", "bg-tone-4-dot"],
  highlight: ["bg-accent text-accent-foreground", "bg-tone-3-dot/50"],
  plain: ["border bg-card", "bg-muted"],
} as const;

/** A top card. A figure with no data yet is passed as zero, with a note saying why. */
export function MetricCard({ tone, label, icon, value, change, note, testId }: { tone: keyof typeof TONES; label: string; icon?: ReactNode; value: ReactNode; change?: string | null; note?: string; testId?: string }) {
  const [card, dot] = TONES[tone];
  return (
    <div className={cn("relative flex h-full min-h-24 flex-col justify-between gap-2 overflow-hidden rounded-panel p-3.5 sm:min-h-32 sm:p-5", card)} data-testid={testId}>
      <span aria-hidden className={cn("absolute -top-6 -right-6 size-16 sm:size-24 rounded-full", dot)} />
      {icon && <span aria-hidden className="absolute top-2.5 right-2.5 sm:top-4 sm:right-4">{icon}</span>}
      <p className="relative pr-6 text-[13px] sm:text-sm">{label}</p>
      <div>
        <p className="flex flex-wrap items-baseline gap-2"><span className="font-heading text-2xl leading-none sm:text-[38px] font-semibold">{value}</span>{change && <span className="text-xs font-semibold">{change}</span>}</p>
        {note && <p className="mt-1 text-xs sm:mt-1.5">{note}</p>}
      </div>
    </div>
  );
}

/** Four top cards in a row, or two by two when the space is narrow. */
export function MetricRow({ children }: { children: ReactNode }) {
  return (
    <div className="@container">
      <div className="grid grid-cols-2 gap-2.5 sm:gap-[14px] @3xl:grid-cols-4">{children}</div>
    </div>
  );
}
