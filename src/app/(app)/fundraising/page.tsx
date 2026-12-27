import Link from "next/link";
import { listFunding } from "@services/fundraising";
import { hasPermission } from "@services/rbac";
import { teamBoard } from "@services/team-board";
import { AskButton } from "@/components/agents/ask-button";
import { SupervisorBoard } from "@/components/agents/supervisor-board";
import { EmptyRow } from "@/components/list-controls";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { AddOpportunity } from "./_components/forms";
import { label } from "./_components/labels";
import { FUNDRAISING_AGENTS } from "./_components/team";

export default async function FundraisingPage() {
  const user = await requireUser("fundraising.read");
  const [board, rows] = await Promise.all([teamBoard(db, user, "fundraising"), listFunding(db)]);
  // What each agent has to show: the records it is most concerned with.
  const work: Record<string, typeof rows> = {
    "opportunity-scout": rows.filter((r) => r.status === "NEW"),
    "opportunity-analyst": rows.filter((r) => r.status === "NEW"),
    "winning-strategist": rows.filter((r) => r.status === "PURSUING" || r.status === "PREPARING" || r.status === "IN_REVIEW"),
    "application-writer": rows.filter((r) => r.status === "PREPARING" || r.status === "IN_REVIEW"),
    "applications-coordinator": rows.filter((r) => r.status === "WAITING_APPROVAL" || r.status === "APPROVED" || r.status === "SUBMITTED"),
  };
  const write = hasPermission(user, "fundraising.write");
  return (
    <div className="space-y-6">
      <SupervisorBoard
        title="Fundraising & Events"
        subtitle="Five agents find, study and prepare. You choose what to pursue, approve the version and send it."
        team="fundraising"
        board={board}
        agents={FUNDRAISING_AGENTS.map((agent) => ({ ...agent, work: work[agent.key].slice(0, 6).map((r) => ({ title: r.name, note: label(r.status), href: `/fundraising/${r.id}` })) }))}
        about=""
        inFlightLabel="Open"
        canAsk={hasPermission(user, "agents.use")}
        canPause={write}
      />

      <div>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div><h2 className="text-base font-semibold">Opportunities</h2><p className="text-sm text-muted-foreground">The one to start soonest comes first.</p></div>
          <div className="flex flex-wrap gap-2">
            {hasPermission(user, "agents.use") && <AskButton agentKey="opportunity-analyst" message="Look at this link, break it down and check our eligibility: ">Paste a link to the Analyst</AskButton>}
            {write && <AddOpportunity />}
          </div>
        </div>
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table>
            <TableHeader><TableRow><TableHead>Opportunity</TableHead><TableHead>Kind</TableHead><TableHead>Closes</TableHead><TableHead>Start by</TableHead><TableHead>Fit</TableHead><TableHead>Ready?</TableHead><TableHead>Owner</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell><Link href={`/fundraising/${row.id}`} className="font-medium underline-offset-2 hover:underline">{row.name}</Link><span className="block text-xs text-muted-foreground">{row.organiser}</span></TableCell>
                  <TableCell>{label(row.kind)}</TableCell>
                  <TableCell className="whitespace-nowrap">{formatDate(row.deadline)}</TableCell>
                  <TableCell className="whitespace-nowrap">{formatDate(row.startBy)}</TableCell>
                  <TableCell>{row.alignmentScore ?? ""}</TableCell>
                  <TableCell>{label(row.readiness)}</TableCell>
                  <TableCell>{row.owner?.name ?? row.owner?.email}</TableCell>
                  <TableCell><Badge variant="outline">{label(row.status)}</Badge></TableCell>
                </TableRow>
              ))}
              {rows.length === 0 && <EmptyRow colSpan={8}>Nothing yet. Add a link, or ask the Opportunity Scout to search.</EmptyRow>}
            </TableBody>
          </Table>
        </div>
      </div>
    </div>
  );
}
