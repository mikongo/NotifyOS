import { Banknote, Hourglass, Send, Trophy } from "@/components/icons";
import { fundingOverview } from "@services/fundraising";
import { formatMoney } from "@services/money";
import { hasPermission } from "@services/rbac";
import { AskButton } from "@/components/agents/ask-button";
import { BarColumns } from "@/components/landing/bar-chart";
import { EmptyNote, MetricCard, MetricRow, Panel } from "@/components/landing/cards";
import { ShortList } from "@/components/landing/list-card";
import { Progress } from "@/components/ui/progress";
import { formatDate } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { SetTargets } from "./_components/forms";

export default async function FundraisingPage() {
  const user = await requireUser("fundraising.read");
  const data = await fundingOverview(db);
  const money = (amount: string, currency = data.currency) => formatMoney(amount, currency);
  const others = (rows: { currency: string; amount: string }[]) => (rows.length ? `Also ${rows.map((row) => money(row.amount, row.currency)).join(", ")}` : undefined);
  const { targets } = data;
  return (
    <div className="space-y-[14px]">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Fundraising & Events</h1>
          <p className="text-muted-foreground">{data.year} at a glance. Amounts are what you recorded on applications; money received is in Finance.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {hasPermission(user, "agents.use") && <AskButton agentKey="applications-coordinator" message="How much have we raised so far this year, how far are we from the target, and what needs me?">Ask for an update</AskButton>}
          {hasPermission(user, "fundraising.approve") && <SetTargets year={data.year} targets={targets} />}
        </div>
      </div>

      <MetricRow>
        <MetricCard tone={1} testId="kpi-raised" label="Raised so far" icon={<Banknote className="size-5" />} value={<span className="text-2xl">{money(data.raised)}</span>} note={others(data.raisedElsewhere) ?? (targets ? `Target ${money(targets.amount)}` : "No target set yet")} />
        <MetricCard tone={2} testId="kpi-pipeline" label="Being applied for" icon={<Hourglass className="size-5" />} value={<span className="text-2xl">{money(data.pipeline)}</span>} note={others(data.pipelineElsewhere) ?? `${data.open} open ${data.open === 1 ? "application" : "applications"}`} />
        <MetricCard tone={3} testId="kpi-submitted" label="Submitted" icon={<Send className="size-5" />} value={String(data.submitted)} note={targets?.applications ? `Target ${targets.applications} this year` : "This year"} />
        <MetricCard tone={4} testId="kpi-win-rate" label="Win rate" icon={<Trophy className="size-5" />} value={data.decided ? `${Math.round((data.won / data.decided) * 100)}%` : "-"} note={data.decided ? `${data.won} of ${data.decided} results` : "No results yet"} />
      </MetricRow>

      <div className="grid gap-[14px] xl:grid-cols-[1fr_2fr]">
        <Panel title="Progress to target">
          {targets && data.percent !== null ? (
            <div className="space-y-3">
              <p className="font-heading text-4xl font-semibold">{data.percent}%</p>
              <Progress value={Math.min(data.percent, 100)} aria-label="Share of the fundraising target raised" />
              <p className="text-sm">{money(data.raised)} of {money(targets.amount)}</p>
              <p className="text-sm text-muted-foreground">{data.remaining === "0.00" ? "Target reached." : `${money(data.remaining!)} to go.`}</p>
              {targets.applications > 0 && <p className="text-sm text-muted-foreground">{data.submitted} of {targets.applications} applications submitted.</p>}
            </div>
          ) : <EmptyNote>Set a target to see progress. {hasPermission(user, "fundraising.approve") ? "Use Set targets above." : "Someone who approves applications can set it."}</EmptyNote>}
        </Panel>
        <Panel title="Applications by stage">
          <BarColumns label="Applications by stage" rows={data.stages.map((stage) => ({ key: stage.label, label: stage.label, value: stage.count }))} />
        </Panel>
      </div>

      <div className="grid gap-[14px] lg:grid-cols-3">
        <Panel title="Needs you">
          <ShortList empty="Nothing is waiting." rows={[
            { key: "decide", title: "To pursue or pass", count: data.toDecide, href: "/fundraising/opportunities" },
            { key: "approve", title: "Waiting for approval", count: data.toApprove, href: "/approvals" },
            { key: "send", title: "Approved, ready to send", count: data.toSend, href: "/fundraising/opportunities" },
            { key: "waiting", title: "Waiting on you, such as an account", count: data.waitingOnYou, href: "/fundraising/opportunities" },
          ].filter((row) => row.count > 0).map(({ count, ...row }) => ({ ...row, end: <strong>{count}</strong> }))} />
        </Panel>
        <Panel title="Start soon">
          <ShortList empty="Nothing has to start in the next 30 days." rows={data.startSoon.map((row) => ({ key: row.id, title: row.name, note: row.organiser, href: `/fundraising/${row.id}`, end: <span className={row.late ? "font-semibold text-destructive" : undefined}>{row.late ? "Start now" : formatDate(row.startBy)}</span> }))} />
        </Panel>
        <Panel title="Latest awards">
          <ShortList empty="No awards recorded this year." rows={data.awards.map((row) => ({ key: row.id, title: row.name, note: row.organiser, href: `/fundraising/${row.id}`, end: <strong>{money(row.amount, row.currency)}</strong> }))} />
        </Panel>
      </div>

      <Panel title="Last 30 days" aside={hasPermission(user, "agents.use") && <AskButton agentKey="applications-coordinator" message="Review the last 30 days of fundraising and give three actions.">Monthly review</AskButton>}>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {([["Found", data.last30.found], ["Submitted", data.last30.submitted], ["Won", data.last30.won], ["Not selected", data.last30.notSelected], ["Passed", data.last30.passed], ["Deadlines missed", data.last30.missed]] as const).map(([name, value]) => (
            <div key={name}><dt className="text-xs text-muted-foreground">{name}</dt><dd className="font-heading text-2xl font-semibold">{value}</dd></div>
          ))}
        </dl>
        {data.last30.lessons.length > 0 && <ul className="mt-3 space-y-1 border-t pt-3 text-sm">{data.last30.lessons.slice(0, 3).map((l) => <li key={l.name}><span className="font-medium">{l.name}</span> ({l.won ? "won" : "not selected"}): {l.note}</li>)}</ul>}
      </Panel>
    </div>
  );
}
