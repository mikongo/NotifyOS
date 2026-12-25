import { salesOverview } from "@services/overviews";
import { hasPermission } from "@services/rbac";
import { salesReferenceData } from "@services/sales";
import { Panel } from "@/components/landing/cards";
import { ChartPanel, LandingLine, MINT, RingPanel, Row, TopCards } from "@/components/landing/landing";
import { ShortList } from "@/components/landing/list-card";
import { Money, shortMoney } from "@/components/landing/money";
import { ProgressList } from "@/components/landing/progress-list";
import { formatDate, formatMoney, titleCase } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { NewOpportunity } from "./sales-forms";

const short = (amount: string) => shortMoney(amount, "KES").replace("KES ", "");

export default async function SalesOverviewPage() {
  const user = await requireUser("sales.read");
  const [data, reference] = await Promise.all([salesOverview(db, user), hasPermission(user, "sales.write") ? salesReferenceData(db) : null]);
  const largest = Math.max(1, ...data.stages.map((row) => Number(row.amount)));
  const change = Number(data.wonBefore) > 0 ? Math.round(((Number(data.won) - Number(data.wonBefore)) / Number(data.wonBefore)) * 100) : null;
  const sold = data.sources.reduce((sum, row) => sum + Number(row.amount), 0);

  return (
    <div className="space-y-[14px]">
      <LandingLine line={data.bestMonth ? `${data.bestMonth} is your best month of the last six.` : "Sales show here as deals are won."}>
        {reference && <NewOpportunity organisations={reference.organisations.map((o) => ({ value: o.id, label: o.name }))} currencies={reference.currencies.map((c) => c.code)} />}
      </LandingLine>
      <TopCards cards={[
        { label: "Won, 30 days", value: <Money amount={data.won} />, note: change === null ? "No earlier sales to compare" : `${change >= 0 ? "Up" : "Down"} ${Math.abs(change)}%` },
        { label: "Open pipeline", value: <Money amount={data.pipeline} />, note: `${data.openCount} deal${data.openCount === 1 ? "" : "s"}`, href: "/sales/pipeline" },
        { label: "Weighted", value: <Money amount={data.weighted} />, note: "Likely to close", href: "/sales/forecast" },
        { label: "Win rate, 90 days", value: `${data.winRate ?? 0}%`, note: data.winRate === null ? "No deals closed yet" : data.winRateBefore === null ? "No earlier figure" : `${data.winRate >= data.winRateBefore ? "Up" : "Down"} ${Math.abs(data.winRate - data.winRateBefore)} points` },
      ]} />
      <Row>
        <ChartPanel title="Sales by month, KES" rows={data.byMonth.map((m) => ({ label: m.label, value: Number(m.amount), shown: short(m.amount) }))} />
        <Panel title="Pipeline by stage" className={MINT}>
          <ProgressList empty="No open deals." rows={data.stages.map((row) => ({ key: row.stage, label: titleCase(row.stage), value: shortMoney(row.amount, "KES"), share: Number(row.amount) / largest }))} />
        </Panel>
      </Row>
      <Row>
        <Panel title="Closing soon" className="lg:col-span-2">
          <ShortList empty="No open deals have a closing date." rows={data.closing.map((row) => ({ key: row.id, mark: true, title: row.title, note: `${titleCase(row.stage)}, ${row.organisation}, ${formatDate(row.date)}`, end: formatMoney(row.amount, row.currency), href: `/sales/opportunities/${row.id}` }))} />
        </Panel>
        <RingPanel title="Where sales come from" total={short(sold.toFixed(2))} caption="KES, 12 months" empty="No won deals yet." rows={data.sources.map((row) => ({ label: row.label, value: Number(row.amount), shown: short(row.amount) }))} />
      </Row>
      {data.otherCurrencies && <p className="text-xs text-muted-foreground">Figures here are KES only. Deals in other currencies are on the Forecast tab.</p>}
    </div>
  );
}
