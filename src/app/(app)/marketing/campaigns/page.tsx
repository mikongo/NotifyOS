import Link from "next/link";
import { listCampaigns } from "@services/marketing";
import { hasPermission } from "@services/rbac";
import { EmptyRow } from "@/components/list-controls";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatMoney, titleCase } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { NewCampaign } from "../marketing-forms";

export default async function CampaignsPage() {
  const user = await requireUser("marketing.read");
  const campaigns = await listCampaigns(db);
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-2xl font-semibold">Campaigns</h1><p className="text-sm text-muted-foreground">The team working on them is on the <Link href="/marketing/agents" className="underline">Agents</Link> page.</p></div>
        {hasPermission(user, "marketing.write") && <NewCampaign />}
      </div>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader><TableRow><TableHead>Campaign</TableHead><TableHead>Channel</TableHead><TableHead>Dates</TableHead><TableHead className="text-right">Budget</TableHead><TableHead>Leads</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
          <TableBody>
            {campaigns.map((campaign) => (
              <TableRow key={campaign.id}>
                <TableCell><Link href={`/marketing/${campaign.id}`} className="font-medium underline-offset-2 hover:underline">{campaign.name}</Link></TableCell>
                <TableCell>{campaign.channel}</TableCell>
                <TableCell className="whitespace-nowrap">{formatDate(campaign.startDate)}{campaign.endDate ? ` to ${formatDate(campaign.endDate)}` : ""}</TableCell>
                <TableCell className="text-right whitespace-nowrap">{campaign.budget ? formatMoney(campaign.budget.toFixed(2), "KES") : ""}</TableCell>
                <TableCell>{campaign._count.leads}</TableCell>
                <TableCell><Badge variant="outline">{titleCase(campaign.status)}</Badge></TableCell>
              </TableRow>
            ))}
            {campaigns.length === 0 && <EmptyRow colSpan={6}>No campaigns yet.</EmptyRow>}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
