import { listApprovals } from "@services/approvals";
import { hasPermission } from "@services/rbac";
import { formatDate } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { ApprovalActions } from "../_components/approval-actions";
import { isMarketingApproval } from "../_data/summary";

export default async function MarketingApprovalsPage() {
  const user = await requireUser("marketing.read");
  const canDecide = hasPermission(user, "approvals.decide");
  const items = canDecide ? (await listApprovals(db, "PENDING")).filter(isMarketingApproval) : [];
  return (
    <div className="space-y-3">
      <h1 className="sr-only">Marketing approvals</h1>
      <p className="text-sm text-muted-foreground">Decisions made here are kept in the audit log. Only someone who approves marketing content can mark it Published.</p>
      {!canDecide && <p className="rounded-xl border bg-card p-5 text-sm">Your role cannot see the approval queue.</p>}
      {canDecide && items.length === 0 && <p className="rounded-xl border bg-card p-5 text-sm">No marketing items are waiting for approval.</p>}
      {items.map((item) => (
        <article key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-5">
          <div>
            <h2 className="font-semibold">{item.summary}</h2>
            <p className="text-xs text-muted-foreground">Requested by {item.requester.name ?? item.requester.email} on {formatDate(item.createdAt)}</p>
          </div>
          {item.requestedBy === user.id ? <p className="text-sm text-muted-foreground">Someone else must decide your request.</p> : <ApprovalActions id={item.id} />}
        </article>
      ))}
    </div>
  );
}
