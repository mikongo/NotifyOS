import Link from "next/link";
import { Eye, FileText, Heart, Target, UserPlus } from "lucide-react";
import { hasPermission } from "@services/rbac";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { cn } from "@/lib/utils";
import { KpiCard, NotConnected, Panel } from "./_components/cards";
import { ViewsChart } from "./_components/charts";
import { Greeting } from "./_components/greeting";
import { AskButton } from "./_components/sekani-ask";
import { getSocialMetrics, type Format, type Metric, type SocialMetrics } from "./_data/connections";
import { getLeadSummary } from "./_data/leads";
import { CHANNEL_LABELS, parseDays, PERIODS, ranges } from "./_data/summary";

const FORMATS: Record<Format, string> = { cartoon: "Cartoon video", carousel: "Carousel", clip: "Edited clip", blog: "Blog" };
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const HOURS = [6, 9, 12, 15, 18, 21];
const hourLabel = (hour: number) => `${hour % 12 || 12}${hour < 12 ? "am" : "pm"}`;
const compact = (n: number) => new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n);
const arrow = (diff: number) => (diff > 0 ? "↑" : diff < 0 ? "↓" : "→");

function percentChange(metric: Metric) {
  if (!metric.previous) return null;
  const change = Math.round(((metric.value - metric.previous) / metric.previous) * 100);
  return `${arrow(change)} ${Math.abs(change)}%`;
}

export default async function OverviewPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const user = await requireUser("marketing.read");
  const days = parseDays((await searchParams).days);
  const canSeeLeads = hasPermission(user, "crm.read");
  const canConnect = hasPermission(user, "integrations.manage");
  const [social, leads] = await Promise.all([getSocialMetrics(ranges(days).current), canSeeLeads ? getLeadSummary(days) : null]);
  const firstName = user.name?.trim().split(/\s+/)[0] ?? null;
  const difference = leads ? leads.total - leads.previous : 0;
  const most = Math.max(1, ...(leads?.byChannel.map((row) => row.count) ?? []));
  const line = leads && leads.total > 0 ? `${leads.total} campaign ${leads.total === 1 ? "lead" : "leads"} in the last ${days} days.` : null;
  const noSource = "No data source yet";

  return (
    <div className="space-y-[14px]">
      <h1 className="sr-only">Marketing</h1>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Greeting firstName={firstName} />
          {line && <p className="mt-1 text-muted-foreground">{line}</p>}
        </div>
        <div className="flex items-center gap-2">
          <nav aria-label="Period" className="flex rounded-lg bg-muted p-1 text-sm">
            {PERIODS.map((period) => <Link key={period} href={`/marketing?days=${period}`} aria-current={period === days ? "true" : undefined} className={cn("rounded-md px-3 py-1.5", period === days && "bg-card font-medium shadow-sm")}>{period} days</Link>)}
          </nav>
          <Link href={`/marketing/report?days=${days}`} className="flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-sm text-primary-foreground"><FileText className="size-4" /> Report</Link>
        </div>
      </div>

      <div className="@container">
        <div className="grid gap-[14px] sm:grid-cols-2 @3xl:grid-cols-4">
          <KpiCard tone="views" label="Views" icon={<Eye className="size-5" />} value={social?.views ? compact(social.views.value) : null} change={social?.views && percentChange(social.views)} note={noSource} />
          <KpiCard tone="engagement" label="Engagement" icon={<Heart className="size-5" />} value={social?.engagement ? `${social.engagement.value}%` : null}
            change={social?.engagement && social.engagement.previous !== null ? `${arrow(social.engagement.value - social.engagement.previous)} ${Math.abs(social.engagement.value - social.engagement.previous).toFixed(1)} pts` : null} note={noSource} />
          <KpiCard tone="followers" label="New followers" icon={<UserPlus className="size-5" />} value={social?.followers ? `+${compact(social.followers.value)}` : null} change={social?.followers && percentChange(social.followers)} note={noSource} />
          <KpiCard tone="leads" label="Leads" icon={<Target className="size-5" />} value={leads ? String(leads.total) : null} change={leads ? `${arrow(difference)} ${Math.abs(difference)}` : null} note="Needs CRM access" />
        </div>
      </div>

      <div className="grid gap-[14px] xl:grid-cols-[2fr_1fr]">
        <Panel title="Views">
          {social?.viewsByDate?.length ? <ViewsChart data={social.viewsByDate} /> : <NotConnected canConnect={canConnect}>Connect Instagram and LinkedIn to see views by channel. These connections are not available yet.</NotConnected>}
        </Panel>
        <Panel title="Leads by channel">
          {!leads ? <NotConnected canConnect={false}>You need CRM access to see leads.</NotConnected>
            : leads.byChannel.length === 0 ? <NotConnected canConnect={false}>No campaign leads in this period. Choose a campaign when you create a lead.</NotConnected>
              : (
                <ul className="flex flex-1 items-end justify-around gap-3 pt-4">
                  {leads.byChannel.map((row) => (
                    <li key={row.channel} className="flex flex-col items-center gap-1 text-xs">
                      <span className="text-xl font-semibold">{row.count}</span>
                      <span aria-hidden className="w-12 rounded-t-lg" style={{ height: `${(row.count / most) * 150}px`, background: `var(--channel-${row.channel === "unrecorded" ? "other" : row.channel})` }} />
                      {CHANNEL_LABELS[row.channel]}
                    </li>
                  ))}
                </ul>
              )}
        </Panel>
      </div>

      <div className="grid gap-[14px] lg:grid-cols-3">
        <Panel title="What people view">
          {social?.formats?.length ? <Formats rows={social.formats} /> : <NotConnected canConnect={canConnect}>Connect a social account to see which formats are watched.</NotConnected>}
        </Panel>
        <Panel title="Best time to post">
          {social?.postingTimes?.length ? <Heatmap cells={social.postingTimes} /> : <NotConnected canConnect={canConnect}>Connect a social account to find your best day and time.</NotConnected>}
        </Panel>
        <Panel title="Top posts">
          {social?.topPosts?.length ? (
            <ol className="space-y-3 text-sm">
              {social.topPosts.slice(0, 3).map((post) => <li key={post.id} className="flex items-center justify-between gap-3"><span>{post.title}<span className="block text-xs text-muted-foreground">{FORMATS[post.format]}</span></span><span className="font-semibold">{compact(post.views)}</span></li>)}
            </ol>
          ) : <NotConnected canConnect={canConnect}>Connect a social account to see your top posts.</NotConnected>}
        </Panel>
      </div>

      <div className="flex items-center justify-between pt-2"><h2 className="text-base font-semibold">Reports</h2><span className="text-xs text-muted-foreground">by Data Analyst</span></div>
      <div className="grid gap-[14px] sm:grid-cols-3">
        <Link href={`/marketing/report?days=${days}`} className="flex items-center justify-between rounded-[18px] bg-highlight p-5 text-sm font-semibold">Last {days} days <span>Open</span></Link>
        {[["Best posts", "Write a report on our best posts."], ["Leads", `Write a report on our leads from the last ${days} days.`]].map(([label, message]) => (
          <AskButton key={label} variant="ghost" agentKey="data-analyst" message={message} className="h-auto justify-between rounded-[18px] border border-dashed bg-card p-5 font-semibold">{label} <span>Create</span></AskButton>
        ))}
      </div>
    </div>
  );
}

function Formats({ rows }: { rows: NonNullable<SocialMetrics["formats"]> }) {
  const total = rows.reduce((sum, row) => sum + row.views, 0) || 1;
  let start = 0;
  const stops = rows.map((row) => {
    const from = start;
    start += (row.views / total) * 100;
    return `var(--format-${row.format}) ${from}% ${start}%`;
  });
  return (
    <div className="flex flex-wrap items-center justify-center gap-5">
      <div aria-hidden className="size-32 rounded-full" style={{ background: `conic-gradient(${stops.join(",")})`, mask: "radial-gradient(circle, transparent 58%, #000 59%)" }} />
      <ul className="space-y-1.5 text-sm">
        {rows.map((row) => <li key={row.format} className="flex items-center gap-2"><span aria-hidden className="size-2.5 rounded-sm" style={{ background: `var(--format-${row.format})` }} />{FORMATS[row.format]} <strong>{Math.round((row.views / total) * 100)}%</strong></li>)}
      </ul>
    </div>
  );
}

function Heatmap({ cells }: { cells: NonNullable<SocialMetrics["postingTimes"]> }) {
  const top = Math.max(1, ...cells.map((cell) => cell.score));
  const best = cells.reduce((a, b) => (b.score > a.score ? b : a));
  return (
    <>
      <p className="mb-2 text-sm font-semibold text-link">Best: {DAYS[best.day]}, {hourLabel(best.hour)}</p>
      <table className="w-full border-separate border-spacing-1 text-xs">
        <thead><tr><td />{HOURS.map((hour) => <th key={hour} scope="col" className="font-normal">{hourLabel(hour)}</th>)}</tr></thead>
        <tbody>
          {DAYS.map((name, day) => (
            <tr key={name}>
              <th scope="row" className="text-left font-normal">{name}</th>
              {HOURS.map((hour) => {
                const score = cells.find((cell) => cell.day === day && cell.hour === hour)?.score ?? 0;
                const level = Math.max(1, Math.ceil((score / top) * 5));
                return <td key={hour} className="h-5 rounded" style={{ background: `var(--heat-${level})` }}><span className="sr-only">Level {level} of 5</span></td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
