import Link from "next/link";
import { redirect } from "next/navigation";
import { executiveDashboard, type PeriodKey } from "@services/dashboard";
import { dec } from "@services/ledger";
import { EmptyNote, MetricCard, Panel } from "@/components/landing/cards";
import { Money, shortMoney } from "@/components/landing/money";
import { PeriodSwitch } from "@/components/landing/period-switch";
import { RingChart } from "@/components/landing/ring-chart";
import { formatDate, formatMoney } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { AgeingChart, CashChart, RevenueExpensesChart } from "./charts";

const PERIODS: { key: PeriodKey; label: string; previous: string }[] = [
  { key: "month", label: "This month", previous: "last month" },
  { key: "quarter", label: "This quarter", previous: "last quarter" },
  { key: "year", label: "This year", previous: "last year" },
  { key: "last12", label: "Last 12 months", previous: "the 12 months before" },
];

const kes = (amount: string) => formatMoney(amount, "KES");

/** The three largest expense accounts and everything else, with each share worked out in Decimal. */
function slices(rows: { name: string; amount: string }[]) {
  const spent = rows.filter((row) => dec(row.amount).gt(0)).sort((a, b) => dec(b.amount).comparedTo(a.amount));
  const total = spent.reduce((sum, row) => sum.plus(row.amount), dec(0));
  const top = spent.slice(0, 3).map((row) => ({ label: row.name, amount: dec(row.amount) }));
  if (spent.length > 3) top.push({ label: "Other", amount: spent.slice(3).reduce((sum, row) => sum.plus(row.amount), dec(0)) });
  return top.map((row, index) => ({
    key: row.label, label: row.label, color: `var(--slice-${index + 1})`,
    value: row.amount.toNumber(), shown: `${row.amount.times(100).div(total).toDecimalPlaces(0)}%`,
  }));
}

function Attention({ label, count, href, testId }: { label: string; count: number; href: string; testId: string }) {
  return (
    <li>
      <Link href={href} className="flex items-center justify-between gap-3 py-2.5 text-sm underline-offset-2 hover:underline">
        {label}
        <span className={`min-w-10 rounded-full px-2 py-0.5 text-center font-semibold tabular-nums ${count > 0 ? "bg-waiting text-waiting-foreground" : "bg-muted"}`} data-testid={testId}>{count}</span>
      </Link>
    </li>
  );
}

export default async function FinanceOverviewPage({ searchParams }: { searchParams: Promise<{ period?: string; report?: string; from?: string; to?: string }> }) {
  const user = await requireUser("finance.read");
  const params = await searchParams;
  // Links to a report from before the Overview existed.
  if (params.report) redirect(`/finance/reports?${new URLSearchParams(params as Record<string, string>)}`);
  const period = PERIODS.find((p) => p.key === params.period) ?? PERIODS[2];
  const { finance, sales, projects, attention } = await executiveDashboard(db, user, { period: period.key });
  if (!finance) redirect("/forbidden");

  const range = `from=${formatDate(finance.period.from)}&to=${formatDate(finance.period.to)}`;
  const pnl = `/finance/reports?report=pnl&${range}`;
  const revenue = dec(finance.revenue);
  const kept = revenue.gt(0) ? dec(finance.netProfit).times(100).div(revenue).toDecimalPlaces(0) : null;
  const card = "rounded-panel focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none";
  const cards = [
    { tone: 1, label: "Revenue", amount: finance.revenue, note: `${kes(finance.previous.revenue)} ${period.previous}`, href: pnl, testId: "stat-revenue" },
    { tone: 2, label: "Expenses", amount: finance.expenses, note: `${kes(finance.previous.expenses)} ${period.previous}`, href: pnl, testId: "stat-expenses" },
    { tone: 3, label: "Net profit", amount: finance.netProfit, note: `${kes(finance.previous.netProfit)} ${period.previous}`, href: pnl, testId: "stat-net" },
    { tone: 4, label: "Clients owe us", amount: finance.receivables.total, note: `${kes(finance.receivables.overdueTotal)} overdue`, href: "/finance/invoices", testId: "stat-receivables" },
    { tone: "highlight", label: "Cash and bank", amount: finance.cash, note: "Today", href: "/finance/reports?report=cf", testId: "stat-cash" },
    { tone: "plain", label: "We owe suppliers", amount: finance.payables, note: "Today", href: "/finance/expenses", testId: "stat-payables" },
  ] as const;
  const shares = slices(finance.expenseAccounts);

  return (
    <div className="space-y-[14px]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted-foreground">{kept ? `We kept ${kept.toString()}% of revenue as profit.` : "No revenue is posted for this period yet."}</p>
        <PeriodSwitch options={PERIODS.map((p) => ({ href: `/finance?period=${p.key}`, label: p.label, active: p.key === period.key }))} />
      </div>

      <div className="grid grid-cols-2 gap-2.5 sm:gap-[14px] lg:grid-cols-3">
        {cards.map((item) => (
          <Link key={item.label} href={item.href} className={card}>
            <MetricCard tone={item.tone} label={item.label} value={<Money amount={item.amount} testId={item.testId} />} note={item.note} />
          </Link>
        ))}
      </div>

      <div className="grid gap-[14px] lg:grid-cols-3">
        <Panel title="Revenue and expenses" className="lg:col-span-2">
          <RevenueExpensesChart months={finance.months} />
          {!finance.hasPostedJournals && <p className="mt-2 text-center text-xs text-muted-foreground" data-testid="no-journals">Nothing has been posted to the ledger yet.</p>}
        </Panel>
        <Panel title="Where money goes">
          <RingChart rows={shares} total={shortMoney(finance.expenses, "KES").replace("KES ", "")} caption="KES spent" />
          {shares.length === 0 && <EmptyNote>No expenses are posted for this period.</EmptyNote>}
        </Panel>
      </div>

      <div className="grid gap-[14px] lg:grid-cols-3">
        <Panel title="Needs attention">
          <ul className="divide-y" data-testid="attention">
            {attention.approvals !== null && <Attention label="Approvals waiting" count={attention.approvals} href="/approvals" testId="attention-approvals" />}
            {attention.invoicesAwaiting !== null && attention.approvals === null && <Attention label="Invoices awaiting approval" count={attention.invoicesAwaiting} href="/finance/invoices" testId="attention-invoices" />}
            {attention.myTasks !== null && <Attention label="My open tasks" count={attention.myTasks} href="/tasks/my" testId="attention-tasks" />}
            {projects && <Attention label="Overdue project tasks" count={projects.overdueTasks} href="/projects" testId="attention-overdue-tasks" />}
            {projects && <Attention label="Overdue milestones" count={projects.overdueMilestones} href="/projects" testId="attention-overdue-milestones" />}
            {attention.partnerFollowUps !== null && <Attention label="Overdue partner follow-ups" count={attention.partnerFollowUps} href="/partnerships" testId="attention-partners" />}
            {attention.pendingLeave !== null && <Attention label="Leave requests waiting" count={attention.pendingLeave} href="/people/leave" testId="attention-leave" />}
          </ul>
        </Panel>
        {sales && (
          <section aria-label="Sales this quarter" className="rounded-panel bg-accent p-5 text-accent-foreground lg:col-span-2" data-testid="dashboard-sales">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold">Sales this quarter</h2>
              <p className="text-xs">Estimates from deals, before tax. Each currency is separate.</p>
            </div>
            {(sales.rows.length > 0 ? sales.rows : [{ currency: "KES", won: "0", pipeline: "0", weighted: "0", target: null, attainmentPercent: null }]).map((row) => (
              <div key={row.currency} className="mt-5">
                <dl className="grid gap-4 sm:grid-cols-3">
                  {([["Won", row.won], ["Open pipeline", row.pipeline], ["Weighted", row.weighted]] as const).map(([label, amount]) => (
                    <div key={label}><dt className="text-xs">{label}</dt><dd className="font-heading text-2xl font-semibold"><Money amount={amount} currency={row.currency} /></dd></div>
                  ))}
                </dl>
                {row.target && row.attainmentPercent !== null && <p className="mt-2 text-xs">{row.attainmentPercent}% of the {formatMoney(row.target, row.currency)} target</p>}
              </div>
            ))}
          </section>
        )}
      </div>

      <div className="grid gap-[14px] lg:grid-cols-3">
        <Panel title="Cash at the end of each month">
          {finance.hasPostedJournals ? <CashChart months={finance.months} /> : <EmptyNote>Nothing posted yet.</EmptyNote>}
        </Panel>
        <Panel title="What clients owe, by age">
          {finance.hasPostedJournals ? <AgeingChart buckets={finance.receivables.buckets} /> : <EmptyNote>Nothing posted yet.</EmptyNote>}
          {finance.receivables.unallocated !== "0.00" && <p className="mt-2 text-xs text-muted-foreground" data-testid="unallocated">Includes {kes(finance.receivables.unallocated)} from manual journals, not linked to an invoice and not aged here.</p>}
        </Panel>
        <Panel title="Largest overdue invoices">
          <ul className="divide-y text-sm">
            {finance.receivables.largestOverdue.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span><Link href={`/finance/invoices/${row.id}`} className="font-medium underline-offset-2 hover:underline">{row.number}</Link><span className="block text-xs text-muted-foreground">{row.client}, {row.daysOverdue} days overdue</span></span>
                <span className="whitespace-nowrap">{kes(row.amount)}</span>
              </li>
            ))}
            {finance.receivables.largestOverdue.length === 0 && <li className="py-2 text-muted-foreground">Nothing is overdue.</li>}
          </ul>
        </Panel>
      </div>

      <p className="text-xs text-muted-foreground">
        From posted journals only, in KES, {formatDate(finance.period.from)} to {formatDate(finance.period.to)}.
        {finance.draftJournals > 0 && ` ${finance.draftJournals} draft journal${finance.draftJournals === 1 ? " is" : "s are"} not included.`}
      </p>
    </div>
  );
}
