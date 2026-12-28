import Link from "next/link";
import { listFunding } from "@services/fundraising";
import { formatMoney } from "@services/money";
import { hasPermission } from "@services/rbac";
import { AskButton } from "@/components/agents/ask-button";
import { EmptyRow } from "@/components/list-controls";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { AddOpportunity } from "../_components/forms";
import { label } from "../_components/labels";

export default async function OpportunitiesPage() {
  const user = await requireUser("fundraising.read");
  const rows = await listFunding(db);
  const write = hasPermission(user, "fundraising.write");
  return (
      <div>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div><h1 className="text-2xl font-semibold">Opportunities</h1><p className="text-sm text-muted-foreground">The one to start soonest comes first.</p></div>
          <div className="flex flex-wrap gap-2">
            {hasPermission(user, "agents.use") && <AskButton agentKey="opportunity-analyst" message="Look at this link, break it down and check our eligibility: ">Paste a link to the Analyst</AskButton>}
            {write && <AddOpportunity />}
          </div>
        </div>
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table>
            <TableHeader><TableRow><TableHead>Opportunity</TableHead><TableHead>Kind</TableHead><TableHead>Amount</TableHead><TableHead>Closes</TableHead><TableHead>Start by</TableHead><TableHead>Fit</TableHead><TableHead>Ready?</TableHead><TableHead>Owner</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell><Link href={`/fundraising/${row.id}`} className="font-medium underline-offset-2 hover:underline">{row.name}</Link><span className="block text-xs text-muted-foreground">{row.organiser}</span></TableCell>
                  <TableCell>{label(row.kind)}</TableCell>
                  <TableCell className="whitespace-nowrap">{row.amountSought && row.currency ? formatMoney(row.amountSought.toFixed(2), row.currency) : ""}</TableCell>
                  <TableCell className="whitespace-nowrap">{formatDate(row.deadline)}</TableCell>
                  <TableCell className="whitespace-nowrap">{formatDate(row.startBy)}</TableCell>
                  <TableCell>{row.alignmentScore ?? ""}</TableCell>
                  <TableCell>{label(row.readiness)}</TableCell>
                  <TableCell>{row.owner?.name ?? row.owner?.email}</TableCell>
                  <TableCell><Badge variant="outline">{label(row.status)}</Badge></TableCell>
                </TableRow>
              ))}
              {rows.length === 0 && <EmptyRow colSpan={9}>Nothing yet. Add a link, or ask the Opportunity Scout to search.</EmptyRow>}
            </TableBody>
          </Table>
        </div>
      </div>
  );
}
