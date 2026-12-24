import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function Panel({ title, aside, className, children }: { title: string; aside?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className={cn("flex min-w-0 flex-col rounded-[18px] border bg-card p-5", className)}>
      <div className="mb-3 flex items-center justify-between gap-2"><h2 className="text-base font-semibold">{title}</h2>{aside}</div>
      {children}
    </section>
  );
}

/** Shown in place of a figure that has no source. Never a zero. */
export function NotConnected({ children, canConnect }: { children: ReactNode; canConnect: boolean }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-1 py-8 text-center text-sm text-muted-foreground">
      <p>{children}</p>
      {canConnect && <Link href="/admin/integrations" className="text-link underline underline-offset-2">Open Integrations</Link>}
    </div>
  );
}

const TONES = {
  views: ["bg-kpi-views text-kpi-views-text", "bg-kpi-views-dot"],
  engagement: ["bg-kpi-engagement text-kpi-engagement-text", "bg-kpi-engagement-dot"],
  followers: ["bg-kpi-followers text-kpi-followers-text", "bg-kpi-followers-dot"],
  leads: ["bg-kpi-leads text-kpi-leads-text", "bg-kpi-leads-dot"],
} as const;

export function KpiCard({ tone, label, icon, value, change, note }: { tone: keyof typeof TONES; label: string; icon: ReactNode; value: string | null; change?: string | null; note?: string }) {
  const [card, dot] = TONES[tone];
  return (
    <div className={cn("relative flex min-h-32 flex-col justify-between overflow-hidden rounded-[18px] p-5", card)} data-testid={`kpi-${tone}`}>
      <span aria-hidden className={cn("absolute -top-6 -right-6 size-24 rounded-full", dot)} />
      <span aria-hidden className="absolute top-4 right-4">{icon}</span>
      <p className="relative text-sm">{label}</p>
      {value === null
        ? <p className="text-sm font-medium">{note}</p>
        : <p className="flex items-baseline gap-2"><span className="font-(family-name:--font-outfit) text-[38px] leading-none font-semibold">{value}</span>{change && <span className="text-xs font-semibold">{change}</span>}</p>}
    </div>
  );
}
