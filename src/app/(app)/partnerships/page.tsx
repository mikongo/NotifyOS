import Link from "next/link";
import { listPartners } from "@services/partnerships";
import { hasPermission } from "@services/rbac";
import { PageHeader } from "@/components/forms";
import { Panel } from "@/components/landing/cards";
import { ChartPanel, MINT, RingPanel, Row, TopCards } from "@/components/landing/landing";
import { ShortList } from "@/components/landing/list-card";
import { ProgressList } from "@/components/landing/progress-list";
import { partnershipsOverview } from "@services/overviews";
import { EmptyRow } from "@/components/list-controls";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, titleCase } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { NewPartner } from "./partner-forms";

export default async function PartnersPage() {
  const user = await requireUser("partnerships.read");
  const [partners, data] = await Promise.all([listPartners(db), partnershipsOverview(db, user)]);
  const now = new Date();
  return (
    <section className="space-y-[14px]">
      <PageHeader title="Partnerships" description={data.overdue === 0 ? "No partner follow-ups are overdue." : `${data.overdue} partner follow-up${data.overdue === 1 ? " is" : "s are"} overdue.`}>
        {hasPermission(user, "partnerships.write") && <NewPartner />}
      </PageHeader>
      <div className="space-y-[14px]">
        <TopCards cards={[
          { label: "Active partners", value: data.active, note: `of ${data.total}` },
          { label: "In talks", value: data.inTalks, note: "prospects" },
          { label: "Overdue follow-ups", value: data.overdue, note: "partners" },
          { label: "Renewals due", value: data.renewals, note: "agreements ending within 60 days" },
        ]} />
        <Row>
          <ChartPanel title="Partners added by quarter" rows={data.byQuarter.map((q) => ({ label: q.label, value: q.count }))} />
          <Panel title="Partners by stage" className={MINT}>
            <ProgressList empty="No partners yet." rows={data.total === 0 ? [] : data.statuses.map((row) => ({ key: row.status, label: titleCase(row.status), value: String(row.count), share: row.count / data.total }))} />
          </Panel>
        </Row>
        <Row>
          <Panel title="Next steps" className="lg:col-span-2">
            <ShortList empty="No follow-ups are planned." rows={data.followUps.map((row) => ({ key: row.id, mark: true, title: row.name, note: row.overdue ? "Overdue" : "Follow up", end: formatDate(row.date), href: `/partnerships/${row.id}` }))} />
          </Panel>
          <RingPanel title="Partner types" total={String(data.total)} caption="partners" empty="No partners yet." rows={data.types.map((row) => ({ label: row.label, value: row.count }))} />
        </Row>
      </div>
      <h2 className="pt-2 text-base font-semibold">All partners</h2>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader><TableRow><TableHead>Partner</TableHead><TableHead>Type</TableHead><TableHead>Contact</TableHead><TableHead>Next follow-up</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
          <TableBody>
            {partners.map((partner) => (
              <TableRow key={partner.id} data-testid={`partner-${partner.name}`}>
                <TableCell><Link href={`/partnerships/${partner.id}`} className="font-medium underline-offset-2 hover:underline">{partner.name}</Link></TableCell>
                <TableCell>{partner.type}</TableCell>
                <TableCell>{partner.contactName}</TableCell>
                <TableCell className="whitespace-nowrap">
                  {formatDate(partner.nextFollowUpAt)}
                  {partner.nextFollowUpAt && partner.nextFollowUpAt < now && <Badge variant="destructive" className="ml-2">Overdue</Badge>}
                </TableCell>
                <TableCell><Badge variant="outline">{titleCase(partner.status)}</Badge></TableCell>
              </TableRow>
            ))}
            {partners.length === 0 && <EmptyRow colSpan={5}>No partners yet.</EmptyRow>}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}
