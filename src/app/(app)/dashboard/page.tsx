import Link from "next/link";
import { listApprovals } from "@services/approvals";
import { executiveDashboard } from "@services/dashboard";
import { dec } from "@services/ledger";
import { callsThisWeek, directorSales, partnershipsOverview, projectsOverview, tasksOverview, type DirectorPeriod } from "@services/overviews";
import { peopleOverview } from "@services/people";
import { hasPermission } from "@services/rbac";
import { EmptyNote, Panel } from "@/components/landing/cards";
import { ChartPanel, RingPanel, Row } from "@/components/landing/landing";
import { Money, shortMoney } from "@/components/landing/money";
import { PeriodSwitch } from "@/components/landing/period-switch";
import { formatDate, formatMoney, titleCase } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { Greeting } from "../marketing/_components/greeting";

const PERIODS: { key: DirectorPeriod; label: string; words: string }[] = [
  { key: "7d", label: "7 days", words: "in the last 7 days" },
  { key: "30d", label: "30 days", words: "in the last 30 days" },
  { key: "quarter", label: "Quarter", words: "this quarter" },
  { key: "12m", label: "12 months", words: "in the last 12 months" },
];

const short = (amount: string) => shortMoney(amount, "KES").replace("KES ", "");
const card = "rounded-panel p-4 sm:p-5";
const cardLink = "rounded-sm underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none";

/** This period as a solid line with an area under it, the one before as a dotted line. Numbers here only place marks. */
function SalesLines({ now, before, labels }: { now: string[]; before: string[]; labels: string[] }) {
  const most = Math.max(...now.map(Number), ...before.map(Number));
  const points = (values: string[]) => values.map((value, index) => `${(index / (values.length - 1)) * 300},${100 - (most ? (Number(value) / most) * 90 : 0)}`).join(" ");
  return (
    <figure className="mt-3">
      <svg viewBox="0 0 300 100" preserveAspectRatio="none" className="h-40 w-full overflow-visible" role="img" aria-label="Sales as this period goes on, against the period before.">
        {[10, 55, 100].map((y) => <line key={y} x1="0" x2="300" y1={y} y2={y} stroke="currentColor" opacity="0.15" vectorEffect="non-scaling-stroke" />)}
        {most > 0 && (
          <>
            <polygon points={`0,100 ${points(now)} 300,100`} fill="var(--tone-3-dot)" opacity="0.2" />
            <polyline points={points(now)} fill="none" stroke="var(--tone-3-dot)" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
            <polyline points={points(before)} fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />
          </>
        )}
      </svg>
      <figcaption className="mt-2 flex justify-between text-xs">
        {labels.filter((_, index) => labels.length <= 7 || index % 2 === 1).map((label) => <span key={label}>{label}</span>)}
      </figcaption>
    </figure>
  );
}

function Small({ title, href, value, note }: { title: string; href: string; value: string; note: string }) {
  return (
    <Link href={href} className="rounded-panel border bg-card p-4 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
      <p className="text-sm text-muted-foreground">{title} &rsaquo;</p>
      <p className="mt-1 font-heading text-2xl font-semibold">{value}</p>
      <p className="text-sm">{note}</p>
    </Link>
  );
}

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ period?: string }> }) {
  const user = await requireUser("dashboard.read");
  const can = (permission: Parameters<typeof hasPermission>[1]) => hasPermission(user, permission);
  const params = await searchParams;
  const period = PERIODS.find((p) => p.key === params.period) ?? PERIODS[1];
  // Each block is read only if the person may see it, so nothing hidden is sent to the browser.
  const [sales, calls, approvals, people, company, projects, partners, tasks, leads] = await Promise.all([
    can("sales.read") ? directorSales(db, user, period.key) : null,
    can("crm.read") ? callsThisWeek(db, user) : null,
    can("approvals.decide") ? listApprovals(db, "PENDING", user) : [],
    can("hr.read") ? peopleOverview(db, user) : null,
    can("finance.read") ? executiveDashboard(db, user, { period: "year" }) : null,
    can("projects.read") ? projectsOverview(db, user) : null,
    can("partnerships.read") ? partnershipsOverview(db, user) : null,
    can("tasks.read") ? tasksOverview(db, user) : null,
    can("marketing.read") ? db.lead.count({ where: { campaignId: { not: null }, archivedAt: null } }) : null,
  ]);

  const change = sales && dec(sales.previousTotal).gt(0) ? dec(sales.total).minus(sales.previousTotal).times(100).div(sales.previousTotal).toDecimalPlaces(0).toNumber() : null;
  const leader = sales?.team[0];
  const line = [
    change !== null ? `Sales are ${change >= 0 ? "up" : "down"} ${Math.abs(change)}%` : null,
    leader ? `${leader.name} leads the team` : null,
  ].filter(Boolean).join(", and ");
  const stageMost = Math.max(1, ...(sales?.stages.map((row) => Number(row.amount)) ?? []));
  const teamMost = Math.max(1, ...(sales?.team.flatMap((row) => [Number(row.amount), Number(row.goal ?? 0)]) ?? []));
  const sold = sales?.sources.reduce((sum, row) => sum.plus(row.amount), dec(0)).toFixed(2) ?? "0";
  const callTotal = calls?.reduce((sum, day) => sum + day.count, 0) ?? 0;
  const callMost = Math.max(1, ...(calls?.map((day) => day.count) ?? []));
  const waiting = [
    ...approvals.filter((item) => item.requestedBy !== user.id).map((item) => ({ key: item.id, mark: "AP", title: item.summary, note: `Asked by ${item.requester.name ?? item.requester.email}`, href: item.action === "content.publish" ? "/marketing/approvals" : "/approvals" })),
    ...(people?.requests ?? []).map((row) => ({ key: row.id, mark: "LV", title: "Leave request", note: `${row.name}, ${formatDate(row.from)} to ${formatDate(row.to)}`, href: "/people/leave" })),
  ];
  const target = sales?.byMonth.findLast((month) => month.target)?.target;

  return (
    <section className="space-y-[14px]">
      <h1 className="sr-only">Executive Dashboard</h1>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Greeting firstName={user.name?.split(" ")[0] ?? null} />
          {line && <p className="mt-1 text-muted-foreground">{line}.</p>}
        </div>
        <PeriodSwitch options={PERIODS.map((p) => ({ href: `/dashboard?period=${p.key}`, label: p.label, active: p.key === period.key }))} />
      </div>

      {sales && (
        <div className="grid gap-[14px] md:grid-cols-2 xl:grid-cols-12">
          <section aria-label="Sales" className={`${card} bg-tone-1 text-tone-1-text md:col-span-2 xl:col-span-6`}>
            <div className="flex flex-wrap justify-between gap-2">
              <h2 className="text-base font-semibold"><Link href="/sales" className={cardLink}>Sales &rsaquo;</Link></h2>
              <p className="text-xs">Solid: this period. Dotted: the one before.</p>
            </div>
            <p className="mt-1 flex items-baseline gap-2">
              <span className="font-heading text-[28px] sm:text-[38px] leading-none font-semibold"><Money amount={sales.total} testId="director-sales" /></span>
              {change !== null && <span className="text-sm font-semibold">{change >= 0 ? "↑" : "↓"} {Math.abs(change)}%</span>}
            </p>
            <SalesLines now={sales.line} before={sales.previousLine} labels={sales.labels} />
          </section>

          <section aria-label="Pipeline" className={`${card} bg-tone-3 text-tone-3-text xl:col-span-3`}>
            <h2 className="text-base font-semibold"><Link href="/sales/pipeline" className={cardLink}>Pipeline &rsaquo;</Link></h2>
            <p className="mt-1 flex flex-wrap items-baseline gap-2">
              <span className="font-heading text-[26px] sm:text-[34px] leading-none font-semibold"><Money amount={sales.pipeline} /></span>
              <span className="text-xs">{sales.openCount} open deal{sales.openCount === 1 ? "" : "s"}</span>
            </p>
            <ul className="mt-3 space-y-3">
              {sales.stages.map((row) => (
                <li key={row.stage}>
                  <p className="flex justify-between gap-2 text-xs"><strong>{titleCase(row.stage)}</strong><span>{row.count} &middot; {shortMoney(row.amount, "KES")}</span></p>
                  <div aria-hidden className="mt-1 h-2 overflow-hidden rounded-full bg-card/60"><div className="h-full rounded-full bg-tone-2" style={{ width: `${(Number(row.amount) / stageMost) * 100}%` }} /></div>
                </li>
              ))}
            </ul>
          </section>

          <section aria-label="Team" className={`${card} flex flex-col bg-tone-2 text-tone-2-text xl:col-span-3`}>
            <h2 className="text-base font-semibold"><Link href="/sales/forecast" className={cardLink}>Team &rsaquo;</Link></h2>
            {leader ? (
              <>
                <p className="mt-1 truncate font-heading text-2xl sm:text-[30px] leading-tight font-semibold">{leader.name}</p>
                <p className="text-xs">leads with {formatMoney(leader.amount, "KES")} {period.words}</p>
                <ul className="mt-auto flex items-end gap-3 pt-4">
                  {sales.team.map((row) => (
                    <li key={row.id} className="min-w-0 flex-1 text-center text-xs">
                      <div className="relative h-28" aria-hidden>
                        <div className="absolute inset-x-0 bottom-0 rounded-t-lg bg-tone-4-dot" style={{ height: `${(Number(row.amount) / teamMost) * 100}%` }} />
                        {row.goal && <div className="absolute inset-x-0 border-t-2" style={{ bottom: `${(Number(row.goal) / teamMost) * 100}%` }} />}
                      </div>
                      <p className="mt-1 truncate">{row.name.split(" ")[0]}</p>
                      <p className="font-semibold">{short(row.amount)}</p>
                      {row.goal && <p>goal {short(row.goal)}</p>}
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="mt-2 text-sm">No deals with an owner were won {period.words}.</p>
            )}
          </section>
        </div>
      )}

      <div className="grid gap-[14px] md:grid-cols-2 xl:grid-cols-12">
        <Panel title="Waiting for you" className="md:col-span-2 xl:col-span-6">
          {waiting.length === 0 ? <EmptyNote>Nothing is waiting for you.</EmptyNote> : (
            <ul className="divide-y" data-testid="waiting">
              {waiting.slice(0, 5).map((item) => (
                <li key={item.key} className="flex items-center gap-3 py-2.5 text-sm">
                  <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-full bg-tone-1 text-xs font-semibold text-tone-1-text">{item.mark}</span>
                  <span className="min-w-0 flex-1"><span className="block truncate font-medium">{item.title}</span><span className="block truncate text-xs text-muted-foreground">{item.note}</span></span>
                  <Link href={item.href} className="rounded-full bg-muted px-4 py-1.5 font-semibold focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">Review</Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        {sales && (
          <div className="grid xl:col-span-3 [&>section]:border-0 [&>section]:bg-tone-4 [&>section]:text-tone-4-text">
            <RingPanel title="Where sales come from" total={short(sold)} caption="KES sold" empty="No sales in this period." rows={sales.sources.map((row) => ({ label: row.label, value: Number(row.amount), shown: short(row.amount) }))} />
          </div>
        )}

        {calls && (
          <section aria-label="Calls this week" className={`${card} flex flex-col bg-accent text-accent-foreground xl:col-span-3`}>
            <h2 className="text-base font-semibold">Calls this week</h2>
            <p className="mt-1 font-heading text-[26px] sm:text-[34px] leading-none font-semibold">{callTotal}</p>
            <ul className="mt-auto flex items-end gap-1 pt-4" aria-label="Calls each day">
              {calls.map((day) => (
                <li key={day.label} className="min-w-0 flex-1 text-center text-xs">
                  <span className="sr-only">{day.count} on </span>
                  <span aria-hidden className="mx-auto block w-full max-w-9 rounded-t-md bg-tone-1" style={{ height: `${(day.count / callMost) * 96}px` }} />
                  <span className="mt-1 block border-t pt-1">{day.label}</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs">Whether someone was reached is not recorded.</p>
          </section>
        )}
      </div>

      {sales && (
        <div className="grid">
          <ChartPanel title="Sales against target" note={target ? `Latest monthly target ${shortMoney(target, "KES")}` : "No monthly target is set"}
            rows={sales.byMonth.map((m) => ({ label: `${m.label} ${short(m.amount)}`, value: Number(m.amount), shown: "", target: m.target ? Number(m.target) : null }))} />
        </div>
      )}
      {sales?.otherCurrencies && <p className="text-xs text-muted-foreground">Sales figures here are KES only, from deals, before tax.</p>}

      <h2 className="pt-2 text-base font-semibold">Across the business</h2>
      <Row>
        <div className="grid gap-[14px] sm:grid-cols-3 lg:col-span-3 xl:grid-cols-6">
          {company?.finance && <Small title="Finance" href="/finance" value={short(company.finance.netProfit)} note="net profit this year, KES" />}
          {leads !== null && <Small title="Marketing" href="/marketing" value={String(leads)} note="campaign leads" />}
          {projects && <Small title="Projects" href="/projects" value={`${projects.onTrack} of ${projects.active}`} note="on track" />}
          {partners && <Small title="Partnerships" href="/partnerships" value={String(partners.active)} note="active" />}
          {people && <Small title="People" href="/people" value={String(people.team)} note="in the team" />}
          {tasks && <Small title="Tasks" href="/tasks" value={String(tasks.dueToday)} note="due today" />}
        </div>
      </Row>
    </section>
  );
}
