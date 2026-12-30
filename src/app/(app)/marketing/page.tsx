import Link from "next/link";
import { Eye, FileText, Heart, Target, UserPlus } from "@/components/icons";
import { hasPermission } from "@services/rbac";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { BarColumns, EmptyPlot } from "@/components/landing/bar-chart";
import { EmptyNote, MetricCard, MetricRow, Panel } from "@/components/landing/cards";
import { ShortList } from "@/components/landing/list-card";
import { PeriodSwitch } from "@/components/landing/period-switch";
import { RingChart } from "@/components/landing/ring-chart";
import { ViewsChart } from "./_components/charts";
import { Greeting } from "./_components/greeting";
import { AskButton } from "@/components/agents/ask-button";
import { getSocialMetrics, type Format, type Metric, type SocialMetrics } from "./_data/connections";
import { getLeadSummary } from "./_data/leads";
import { CHANNEL_LABELS, parseDays, PERIODS, ranges } from "./_data/summary";

const FORMATS: Record<Format, string> = { cartoon: "Cartoon video", carousel: "Carousel", clip: "Edited clip", blog: "Blog" };
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const HOURS = [6, 9, 12, 15, 18, 21];
const CHANNELS = ["linkedin", "instagram", "email"] as const;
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
  // The three channels are always shown, at zero until leads arrive.
  const channelKeys = [...new Set([...CHANNELS, ...(leads?.byChannel.map((row) => row.channel) ?? [])])];
  const channelRows = channelKeys.map((channel) => ({
    key: channel, label: CHANNEL_LABELS[channel], value: leads?.byChannel.find((row) => row.channel === channel)?.count ?? 0,
    color: `var(--channel-${channel === "unrecorded" ? "other" : channel})`,
  }));
  const line = leads && leads.total > 0 ? `${leads.total} campaign ${leads.total === 1 ? "lead" : "leads"} in the last ${days} days.` : null;
  const noSource = "Not connected yet";

  return (
    <div className="space-y-[14px]">
      <h1 className="sr-only">Marketing</h1>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Greeting firstName={firstName} />
          {line && <p className="mt-1 text-muted-foreground">{line}</p>}
        </div>
        <div className="flex items-center gap-2">
          <PeriodSwitch options={PERIODS.map((period) => ({ href: `/marketing?days=${period}`, label: `${period} days`, active: period === days }))} />
          <Link href={`/marketing/report?days=${days}`} className="flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-sm text-primary-foreground"><FileText className="size-4" /> Report</Link>
        </div>
      </div>

      <MetricRow>
        <MetricCard tone={1} testId="kpi-views" label="Views" icon={<Eye className="size-5" />} value={compact(social?.views?.value ?? 0)} change={social?.views && percentChange(social.views)} note={social?.views ? undefined : noSource} />
        <MetricCard tone={2} testId="kpi-engagement" label="Engagement" icon={<Heart className="size-5" />} value={`${social?.engagement?.value ?? 0}%`}
          change={social?.engagement && social.engagement.previous !== null ? `${arrow(social.engagement.value - social.engagement.previous)} ${Math.abs(social.engagement.value - social.engagement.previous).toFixed(1)} pts` : null} note={social?.engagement ? undefined : noSource} />
        <MetricCard tone={3} testId="kpi-followers" label="New followers" icon={<UserPlus className="size-5" />} value={social?.followers ? `+${compact(social.followers.value)}` : "0"} change={social?.followers && percentChange(social.followers)} note={social?.followers ? undefined : noSource} />
        <MetricCard tone={4} testId="kpi-leads" label="Leads" icon={<Target className="size-5" />} value={leads ? String(leads.total) : "-"} change={leads ? `${arrow(difference)} ${Math.abs(difference)}` : null} note={leads ? undefined : "Needs CRM access"} />
      </MetricRow>

      <div className="grid gap-[14px] xl:grid-cols-[2fr_1fr]">
        <Panel title="Views">
          {social?.viewsByDate?.length ? <ViewsChart data={social.viewsByDate} /> : (
            <><EmptyPlot label="Views by date: no data yet" /><EmptyNote canConnect={canConnect}>Instagram and LinkedIn are not connected yet.</EmptyNote></>
          )}
        </Panel>
        <Panel title="Leads by channel">
          {!leads ? <EmptyNote>You need CRM access to see leads.</EmptyNote> : <BarColumns label="Leads by channel" rows={channelRows} />}
        </Panel>
      </div>

      <div className="grid gap-[14px] lg:grid-cols-3">
        <Panel title="What people view">
          {social?.formats?.length ? <Formats rows={social.formats} /> : <><RingChart rows={[]} total="0" caption="views" /><EmptyNote canConnect={canConnect}>No social account is connected yet.</EmptyNote></>}
        </Panel>
        <Panel title="Best time to post">
          <Heatmap cells={social?.postingTimes ?? []} />
        </Panel>
        <Panel title="Top posts">
          <ShortList empty="No posts yet." rows={(social?.topPosts ?? []).slice(0, 3).map((post) => ({ key: post.id, title: post.title, note: FORMATS[post.format], end: <strong>{compact(post.views)}</strong> }))} />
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
  return <RingChart total={compact(total)} caption="views" rows={rows.map((row) => ({ key: row.format, label: FORMATS[row.format], value: row.views, color: `var(--format-${row.format})`, shown: `${Math.round((row.views / total) * 100)}%` }))} />;
}

function Heatmap({ cells }: { cells: NonNullable<SocialMetrics["postingTimes"]> }) {
  const top = Math.max(1, ...cells.map((cell) => cell.score));
  const best = cells.length ? cells.reduce((a, b) => (b.score > a.score ? b : a)) : null;
  return (
    <>
      <p className="mb-2 text-sm font-semibold text-link">{best ? `Best: ${DAYS[best.day]}, ${hourLabel(best.hour)}` : "No posting data yet"}</p>
      <table className="w-full border-separate border-spacing-1 text-xs">
        <thead><tr><td />{HOURS.map((hour) => <th key={hour} scope="col" className="font-normal">{hourLabel(hour)}</th>)}</tr></thead>
        <tbody>
          {DAYS.map((name, day) => (
            <tr key={name}>
              <th scope="row" className="text-left font-normal">{name}</th>
              {HOURS.map((hour) => {
                const score = cells.find((cell) => cell.day === day && cell.hour === hour)?.score ?? 0;
                const level = cells.length ? Math.max(1, Math.ceil((score / top) * 5)) : 0;
                return <td key={hour} className="h-5 rounded" style={{ background: level ? `var(--heat-${level})` : "var(--muted)" }}><span className="sr-only">{level ? `Level ${level} of 5` : "No data"}</span></td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
