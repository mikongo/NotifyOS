import type { CampaignStatus, ContentStatus, PrismaClient } from "@prisma/client";
import { requestApproval } from "./approvals";
import { audit } from "./audit";
import { CONTENT_PUBLISH, copyOf, lockContent, matchesCopy, visibleAttachments, type ContentCopy } from "./content-approval";
import { badRequest, conflict, forbidden, notFound } from "./errors";
import { dec } from "./ledger";
import { hasPermission, type AuthUser } from "./rbac";

const person = { select: { id: true, email: true, name: true } } as const;

export type CampaignInput = {
  name: string; channel?: string | null; status?: CampaignStatus; startDate?: Date | null; endDate?: Date | null; budget?: string | null; leadTarget?: number | null; goal?: string | null; ownerId?: string | null;
};

export function listCampaigns(db: PrismaClient) {
  return db.campaign.findMany({ orderBy: { createdAt: "desc" }, take: 200, include: { owner: person, _count: { select: { leads: true, content: true } } } });
}

export async function createCampaign(db: PrismaClient, actor: AuthUser, input: CampaignInput) {
  if (input.startDate && input.endDate && input.endDate < input.startDate) throw badRequest("A campaign must end after it starts");
  return db.$transaction(async (tx) => {
    const created = await tx.campaign.create({ data: { ...input, ownerId: input.ownerId ?? actor.id } });
    await audit(tx, { actorId: actor.id, action: "campaign.create", entity: "Campaign", entityId: created.id });
    return created;
  });
}

export async function updateCampaign(db: PrismaClient, actor: AuthUser, id: string, input: Partial<CampaignInput>) {
  return db.$transaction(async (tx) => {
    const updated = await tx.campaign.updateMany({ where: { id }, data: input });
    if (updated.count !== 1) throw notFound("Campaign not found");
    await audit(tx, { actorId: actor.id, action: "campaign.update", entity: "Campaign", entityId: id, meta: { fields: Object.keys(input) } });
    return tx.campaign.findUniqueOrThrow({ where: { id } });
  });
}

/**
 * Results come from real records: leads tagged to the campaign, the deals they became, and posted expenses tagged to it.
 * Won value is in KES only: a deal in another currency is counted but not added, because deals carry no exchange rate.
 */
export async function getCampaign(db: PrismaClient, id: string) {
  const campaign = await db.campaign.findUnique({
    where: { id },
    include: {
      owner: person,
      content: { orderBy: { publishDate: "asc" } },
      leads: { select: { id: true, name: true, company: true, status: true, convertedOpportunity: { select: { id: true, title: true, stage: true, value: true, currency: true } } }, orderBy: { createdAt: "desc" } },
      expenses: { select: { journalEntryId: true, accountId: true } },
    },
  });
  if (!campaign) throw notFound("Campaign not found");
  const lines = await db.journalLine.findMany({
    where: { entryId: { in: campaign.expenses.map((e) => e.journalEntryId) }, entry: { status: "POSTED", reversedBy: null } },
    select: { entryId: true, accountId: true, debit: true },
  });
  const accountOf = new Map(campaign.expenses.map((e) => [e.journalEntryId, e.accountId]));
  const spend = lines.filter((line) => accountOf.get(line.entryId) === line.accountId).reduce((sum, line) => sum.plus(line.debit.toString()), dec(0));
  const won = campaign.leads.map((lead) => lead.convertedOpportunity).filter((deal) => deal?.stage === "WON");
  const wonKes = won.filter((deal) => deal!.currency === "KES").reduce((sum, deal) => sum.plus(deal!.value.toString()), dec(0));
  const { expenses: _expenses, ...rest } = campaign;
  return {
    ...rest,
    results: {
      leads: campaign.leads.length,
      converted: campaign.leads.filter((lead) => lead.status === "CONVERTED").length,
      wonDeals: won.length,
      wonValueKes: wonKes.toFixed(2),
      wonOtherCurrency: won.length - won.filter((deal) => deal!.currency === "KES").length,
      spend: spend.toFixed(2),
      budgetRemaining: campaign.budget ? dec(campaign.budget).minus(spend).toFixed(2) : null,
    },
  };
}

// ---- Content calendar ------------------------------------------------------------------------------------------

export type ContentInput = { title: string; campaignId?: string | null; channel?: string | null; status?: ContentStatus; publishDate?: Date | null; url?: string | null; ownerId?: string | null };

export function listContent(db: PrismaClient) {
  return db.contentItem.findMany({
    orderBy: [{ publishDate: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }], take: 300,
    include: { campaign: { select: { id: true, name: true } }, owner: person },
  });
}

/** Marking content Published is the approval step, so it needs its own permission. */
function assertMayPublish(actor: AuthUser) {
  if (!hasPermission(actor, "marketing.approve")) throw forbidden("Only someone who approves marketing content can mark it Published");
}

export async function createContent(db: PrismaClient, actor: AuthUser, input: ContentInput) {
  if (input.status === "PUBLISHED") assertMayPublish(actor);
  if (input.campaignId && !await db.campaign.findUnique({ where: { id: input.campaignId }, select: { id: true } })) throw badRequest("That campaign does not exist");
  return db.$transaction(async (tx) => {
    const created = await tx.contentItem.create({ data: { ...input, ownerId: input.ownerId ?? actor.id } });
    await audit(tx, { actorId: actor.id, action: "content.create", entity: "ContentItem", entityId: created.id });
    return created;
  });
}

const LOCKED_FIELDS = { title: "title", channel: "channel", publishDate: "publish date", campaignId: "campaign", status: "status" } as const;

export async function updateContent(db: PrismaClient, actor: AuthUser, id: string, input: Partial<ContentInput>) {
  return db.$transaction(async (tx) => {
    await lockContent(tx, id);
    const existing = await tx.contentItem.findUnique({ where: { id } });
    if (!existing) throw notFound("Content not found");
    if (input.status === "SCHEDULED" || input.status === "PUBLISHED") {
      // Editing something already published is not publishing it again.
      if (input.status === "PUBLISHED" && existing.status !== "PUBLISHED") assertMayPublish(actor);
      if (!(input.publishDate ?? existing.publishDate)) throw conflict("Set a publish date first");
    }
    const comparable = (value: unknown) => (value instanceof Date ? value.getTime() : value);
    const changed = (Object.keys(LOCKED_FIELDS) as (keyof typeof LOCKED_FIELDS)[])
      .filter((field) => input[field] !== undefined && comparable(input[field]) !== comparable(existing[field]));

    let data = input;
    if (changed.length > 0) {
      if (await tx.approvalRequest.count({ where: { action: CONTENT_PUBLISH, entityId: id, status: "PENDING" } })) {
        throw conflict(`This item is waiting for approval, so its ${changed.map((f) => LOCKED_FIELDS[f]).join(", ")} cannot be changed`);
      }
      const approved = await tx.approvalRequest.findFirst({ where: { action: CONTENT_PUBLISH, entityId: id, status: "APPROVED" }, orderBy: { createdAt: "desc" } });
      const copy = approved && copyOf(approved.payload);
      // Publishing an approved item is what the approval was for. Any other change needs approving again.
      if (approved && copy && !copy.voidedAt && matchesCopy(existing, copy) && changed.some((f) => f !== "status" || input.status !== "PUBLISHED")) {
        data = { ...input, status: "DRAFT" };
        await tx.approvalRequest.update({ where: { id: approved.id }, data: { payload: { ...copy, voidedAt: new Date().toISOString() } } });
        await audit(tx, { actorId: actor.id, action: "content.approval_void", entity: "ContentItem", entityId: id, meta: { approvalId: approved.id, fields: changed } });
      }
    }
    const updated = await tx.contentItem.update({ where: { id }, data });
    await audit(tx, { actorId: actor.id, action: "content.update", entity: "ContentItem", entityId: id, meta: { fields: Object.keys(input) } });
    return updated;
  });
}

// ---- Approval of a post ----------------------------------------------------------------------------------------

export type ContentApprovalInput = { text: string; documentIds?: string[]; files?: string[] };

export async function requestContentApproval(db: PrismaClient, actor: AuthUser, id: string, input: ContentApprovalInput) {
  if (!hasPermission(actor, "marketing.write")) throw forbidden();
  const text = input.text.trim();
  return db.$transaction(async (tx) => {
    await lockContent(tx, id);
    const item = await tx.contentItem.findUnique({ where: { id }, include: { campaign: { select: { name: true } } } });
    if (!item) throw notFound("Content not found");
    if (item.status !== "DRAFT") throw conflict("Only a draft can be sent for approval");
    const missing = [!item.channel && "a channel", !item.publishDate && "a publish date", !text && "the final text"].filter(Boolean);
    if (missing.length > 0) throw badRequest(`Before asking for approval, this item needs ${missing.join(" and ")}`);

    const ids = [...new Set(input.documentIds ?? [])];
    const documents = ids.length ? await tx.document.findMany({ where: { id: { in: ids } }, select: { id: true, currentVersionId: true } }) : [];
    const attachments = documents.flatMap((d) => (d.currentVersionId ? [{ documentId: d.id, versionId: d.currentVersionId }] : []));
    // Unknown, unreadable and fileless documents get one answer, so an id cannot be probed.
    if (attachments.length !== ids.length || (await visibleAttachments(tx, actor, attachments)).length !== ids.length) throw badRequest("One of those documents cannot be attached");

    const copy: ContentCopy = {
      title: item.title, text, channel: item.channel, publishDate: item.publishDate!.toISOString(), campaignId: item.campaignId, campaignName: item.campaign?.name ?? null,
      attachments, files: (input.files ?? []).map((name) => name.trim()).filter(Boolean),
    };
    const request = await requestApproval(tx, {
      action: CONTENT_PUBLISH, entityType: "ContentItem", entityId: id, requestedBy: actor.id, payload: copy,
      summary: `Approve post: ${item.title} (${item.channel}, ${copy.publishDate!.slice(0, 10)})`,
    });
    await audit(tx, { actorId: actor.id, action: "content.request_approval", entity: "ContentItem", entityId: id, meta: { approvalId: request.id } });
    return { id: request.id };
  });
}
