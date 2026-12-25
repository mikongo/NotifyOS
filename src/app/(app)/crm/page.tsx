import { redirect } from "next/navigation";
import { organisationOptions } from "@services/crm";
import { crmOverview } from "@services/overviews";
import { hasPermission } from "@services/rbac";
import { Panel } from "@/components/landing/cards";
import { ChartPanel, LandingLine, MINT, RingPanel, Row, TopCards } from "@/components/landing/landing";
import { ShortList } from "@/components/landing/list-card";
import { ProgressList } from "@/components/landing/progress-list";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { NewContact, NewOrganisation } from "./crm-forms";

export default async function CrmOverviewPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string }> }) {
  const user = await requireUser("crm.read");
  const params = await searchParams;
  // Searches and pages of the organisation list saved from before it had its own tab.
  if (params.q || params.page) redirect(`/crm/organisations?${new URLSearchParams(params as Record<string, string>)}`);
  const canWrite = hasPermission(user, "crm.write");
  const [data, organisations] = await Promise.all([crmOverview(db, user), canWrite ? organisationOptions(db) : []]);
  const mostSource = Math.max(1, ...data.leadSources.map((row) => row.count));
  const change = data.newLeads - data.leadsBefore;

  return (
    <div className="space-y-[14px]">
      <LandingLine line={data.due === 0 ? "No follow-ups are due." : `${data.due} follow-up${data.due === 1 ? " is" : "s are"} due.`}>
        {canWrite && (organisations.length > 0 ? <NewContact organisations={organisations.map((o) => ({ value: o.id, label: o.name }))} /> : <NewOrganisation />)}
      </LandingLine>
      <TopCards cards={[
        { label: "Contacts", value: data.contacts, note: `${data.newContacts} new this month`, href: "/crm/contacts" },
        { label: "Organisations", value: data.organisations, note: `${data.newOrganisations} new this month`, href: "/crm/organisations" },
        { label: "New leads", value: data.newLeads, note: change === 0 ? "Same as last month" : `${Math.abs(change)} ${change > 0 ? "more" : "fewer"} than last month`, href: "/crm/leads" },
        { label: "Follow-ups due", value: data.due, note: `${data.late} late`, href: "/crm/activities?open=1" },
      ]} />
      <Row>
        <ChartPanel title="New contacts" rows={data.byMonth.map((m) => ({ label: m.label, value: m.count }))} />
        <Panel title="Where leads come from" className={MINT}>
          <ProgressList empty="No leads yet." rows={data.leadSources.map((row) => ({ key: row.label, label: row.label, value: String(row.count), share: row.count / mostSource }))} />
        </Panel>
      </Row>
      <Row>
        <Panel title="Follow up today" className="lg:col-span-2">
          <ShortList empty="Nothing to follow up today." rows={data.followUps.map((row) => ({ key: row.id, mark: true, title: row.who, note: row.subject, end: row.late ? "Late" : "Today", href: "/crm/activities?open=1" }))} />
        </Panel>
        <RingPanel title="Who we know" total={String(data.organisations)} caption="organisations" empty="No organisations yet." rows={data.industries.map((row) => ({ label: row.label, value: row.count }))} />
      </Row>
    </div>
  );
}
