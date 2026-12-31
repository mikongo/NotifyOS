import { contentApprovalStates, type ContentApprovalState } from "@services/content-approval";
import { listDocuments } from "@services/documents";
import { listCampaigns, listContent } from "@services/marketing";
import { hasPermission } from "@services/rbac";
import { instagramChannel } from "@services/social";
import Link from "next/link";
import { ActionButton } from "@/components/action-button";
import { EmptyRow } from "@/components/list-controls";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, titleCase, toClient } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { AskButton } from "@/components/agents/ask-button";
import { SendForApproval } from "../_components/send-for-approval";
import { WeekBoard } from "../_components/week-board";
import { EditContent, NewContent } from "../marketing-forms";

export default async function ContentPage({ searchParams }: { searchParams: Promise<{ week?: string }> }) {
  const { week } = await searchParams;
  const user = await requireUser("marketing.read");
  const canWrite = hasPermission(user, "marketing.write");
  const [content, campaigns] = await Promise.all([listContent(db), canWrite ? listCampaigns(db) : []]);
  const items = toClient(content);
  const [approvals, documents] = await Promise.all([
    contentApprovalStates(db, content),
    canWrite && hasPermission(user, "documents.read") ? listDocuments(db, user, { withMarketingDrafts: true }) : [],
  ]);
  return (
    <>
      <h1 className="sr-only">Content calendar</h1>
      <WeekBoard items={items} week={week} />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">A plan of what goes out when. Approved Instagram items can be posted from here. For other channels, publish there and record it here.</p>
        <div className="flex flex-wrap gap-2">
          <AskButton agentKey="content-creator" message="Suggest content ideas for this week.">Suggest ideas for this week</AskButton>
          {canWrite && <NewContent campaigns={campaigns.map((c) => ({ value: c.id, label: c.name }))} />}
        </div>
      </div>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader><TableRow><TableHead>Publish date</TableHead><TableHead>Title</TableHead><TableHead>Channel</TableHead><TableHead>Campaign</TableHead><TableHead>Status</TableHead><TableHead /></TableRow></TableHeader>
          <TableBody>
            {items.map((item) => (
              <TableRow key={item.id} data-testid={`content-${item.title}`}>
                <TableCell className="whitespace-nowrap">{formatDate(item.publishDate)}</TableCell>
                <TableCell className="font-medium">{item.title}</TableCell>
                <TableCell>{item.channel}</TableCell>
                <TableCell>{item.campaign?.name}</TableCell>
                <TableCell>
                  <Badge variant="outline">{titleCase(item.status)}</Badge>
                  <ApprovalLine state={approvals[item.id]} />
                </TableCell>
                <TableCell>
                  {hasPermission(user, "marketing.approve") && item.status === "SCHEDULED" && instagramChannel(item.channel) && approvals[item.id] && !approvals[item.id].waiting && (
                    <div className="mb-1 flex justify-end">
                      <ActionButton url={`/api/v1/content/${item.id}/post`} label="Post to Instagram" variant="default" confirm={`Post "${item.title}" to Instagram now? It will be public.`} />
                    </div>
                  )}
                  <div className="flex justify-end gap-2">
                    <Button asChild variant="outline" size="sm"><Link href={`/marketing/content/${item.id}`} aria-label={`View ${item.title}`}>View</Link></Button>
                    {canWrite && <>
                      {item.status === "DRAFT" && !approvals[item.id]?.waiting && <SendForApproval item={item} documents={documents.filter((d) => d.currentVersion).map((d) => ({ id: d.id, title: d.title }))} />}
                      <EditContent item={item} />
                    </>}
                  </div>
                </TableCell>
              </TableRow>
            ))}
            {items.length === 0 && <EmptyRow colSpan={6}>No content planned yet.</EmptyRow>}
          </TableBody>
        </Table>
      </div>
    </>
  );
}

function ApprovalLine({ state }: { state: ContentApprovalState | undefined }) {
  if (!state) return null;
  return (
    <span className="mt-1 block text-xs text-muted-foreground">
      {state.waiting ? "Waiting for approval" : `Approved by ${state.approvedBy}, ${formatDate(state.approvedAt)}`}
    </span>
  );
}
