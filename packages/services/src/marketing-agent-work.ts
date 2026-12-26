import type { PrismaClient } from "@prisma/client";
import { claudeConfigured } from "./claude";
import { CONTENT_PUBLISH } from "./content-approval";
import { documentAccessFilter } from "./documents";
import { marketingAgentsStatus } from "./marketing-team";
import { MARKETING_AGENT_KEYS } from "./marketing-agent-keys";
import { hasPermission, type AuthUser } from "./rbac";

type AgentKey = (typeof MARKETING_AGENT_KEYS)[number];
export type AgentWork = { status: "done" | "needs-you" | "ready"; work: { title: string; note: string; href?: string }[] };

/**
 * What each agent has saved for a campaign, read from the audit log. Null while nothing is connected and nothing was
 * ever saved. A document is listed only for someone who may open it.
 */
export async function marketingAgentWork(db: PrismaClient, viewer: AuthUser, campaignId: string) {
  const [logs, access] = await Promise.all([
    db.auditLog.findMany({
      where: { action: { startsWith: "marketing_agent." }, meta: { path: ["campaignId"], equals: campaignId } },
      orderBy: { createdAt: "desc" }, take: 500, select: { action: true, entityId: true, meta: true },
    }),
    marketingAgentsStatus(db),
  ]);
  if (logs.length === 0 && !access.on && !claudeConfigured()) return null;

  const ids = logs.flatMap((l) => (l.entityId ? [l.entityId] : []));
  const [documents, content, waiting] = await Promise.all([
    hasPermission(viewer, "documents.read") ? db.document.findMany({ where: { ...documentAccessFilter(viewer), id: { in: ids } }, select: { id: true, title: true, category: true } }) : [],
    db.contentItem.findMany({ where: { id: { in: ids } }, select: { id: true, title: true, status: true } }),
    db.approvalRequest.findMany({ where: { action: CONTENT_PUBLISH, status: "PENDING", entityId: { in: ids } }, select: { id: true, entityId: true } }),
  ]);
  const waitingItems = new Set(waiting.map((w) => w.entityId));
  const waitingIds = new Set(waiting.map((w) => w.id));
  const decides = hasPermission(viewer, "marketing.approve") && hasPermission(viewer, "approvals.decide");

  const result = {} as Record<AgentKey, AgentWork>;
  for (const key of MARKETING_AGENT_KEYS) {
    const mine = logs.filter((l) => (l.meta as { agent?: string }).agent === key);
    const work: AgentWork["work"] = [];
    // Newest first, and one line for each thing however often it was saved.
    for (const entityId of new Set(mine.map((l) => l.entityId))) {
      const document = documents.find((d) => d.id === entityId);
      const item = content.find((c) => c.id === entityId);
      if (document) work.push({ title: document.title, note: document.category ?? "Document", href: `/documents/${document.id}` });
      else if (item) {
        const pending = waitingItems.has(item.id);
        work.push({ title: item.title, note: pending ? "Waiting for approval" : item.status[0] + item.status.slice(1).toLowerCase(), href: pending && decides ? "/marketing/approvals" : "/marketing/content" });
      }
    }
    const needsYou = mine.some((l) => waitingIds.has((l.meta as { approvalId?: string }).approvalId ?? ""));
    result[key] = { status: needsYou ? "needs-you" : work.length > 0 ? "done" : "ready", work };
  }
  return result;
}
