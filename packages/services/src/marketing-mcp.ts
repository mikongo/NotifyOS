import type { PrismaClient } from "@prisma/client";
import { McpServer } from "@modelcontextprotocol/server";
import { z, ZodError } from "zod";
import { audit } from "./audit";
import { CONTENT_PUBLISH, copyOf } from "./content-approval";
import { documentAccessFilter, uploadDocument } from "./documents";
import { AppError, badRequest, forbidden, notFound, conflict } from "./errors";
import { teamPaused } from "./team-board";
import { channelOf } from "./lead-channel";
import { MARKETING_AGENT_KEYS } from "./marketing-agent-keys";
import { createContent, requestContentApproval, updateContent } from "./marketing";
import { hasPermission, type AuthUser } from "./rbac";

/**
 * The only things the outside marketing agents can do. Each tool calls the same services as the screens, as the
 * "Marketing agents" user. Nothing here approves, publishes, schedules, sends, spends, deletes or changes settings,
 * and nothing returns a lead's personal details or a deal's value.
 */

/** Vercel refuses requests over about 4.5 MB, and a file grows by a third when encoded. See docs/deploy-vercel.md. */
export const MAX_AGENT_FILE_BYTES = 3 * 1024 * 1024;
/** A file sent as it is does not grow, so it can be a little larger. */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
const TOO_LARGE = "Files can be at most 3 MB here. Keep it in the team folder and give its name in `files` when asking for approval.";

/** Who may open what the agents save. Super Admins can open every document anyway. */
const DOCUMENT_ROLES = ["MARKETING", "MARKETING_LEAD", "FOUNDER_DIRECTOR"];

const agent = z.enum(MARKETING_AGENT_KEYS).describe("Which agent is saving");
const id = z.string().uuid();
const day = z.iso.date().describe("YYYY-MM-DD");

function assertMay(user: AuthUser, permission: string) {
  if (!hasPermission(user, permission)) throw forbidden(`The Marketing agents user needs ${permission}`);
}

async function campaignFor(db: PrismaClient, campaignId: string, mustBeActive: boolean) {
  const campaign = await db.campaign.findUnique({ where: { id: campaignId }, select: { id: true, name: true, status: true } });
  if (!campaign) throw notFound("Campaign not found");
  if (mustBeActive && campaign.status !== "ACTIVE") throw badRequest("That campaign is not Active");
  return campaign;
}

/** A content item this user made, going by the audit log. Who owns it can be changed; who created it cannot. */
async function ownItem(db: PrismaClient, user: AuthUser, contentId: string) {
  const [item, created] = await Promise.all([
    db.contentItem.findUnique({ where: { id: contentId } }),
    db.auditLog.count({ where: { action: "content.create", entity: "ContentItem", entityId: contentId, actorId: user.id } }),
  ]);
  if (!item || created === 0) throw forbidden("The agents can only work on content they created");
  return item;
}

const record = (db: PrismaClient, user: AuthUser, action: string, entity: string, entityId: string, meta: { agent: string; campaignId: string; approvalId?: string }) =>
  audit(db, { actorId: user.id, action: `marketing_agent.${action}`, entity, entityId, meta });

// ---- Reading ---------------------------------------------------------------------------------------------------

export async function listLaunchedCampaigns(db: PrismaClient, user: AuthUser) {
  assertMay(user, "marketing.read");
  const campaigns = await db.campaign.findMany({
    where: { status: "ACTIVE" }, orderBy: { startDate: "desc" }, take: 100,
    select: { id: true, name: true, goal: true, channel: true, startDate: true, endDate: true, budget: true, leadTarget: true },
  });
  return campaigns.map((c) => ({ ...c, budget: c.budget?.toFixed(2) ?? null, currency: "KES" }));
}

export async function campaignResults(db: PrismaClient, user: AuthUser, campaignId: string) {
  assertMay(user, "marketing.read");
  const campaign = await campaignFor(db, campaignId, false);
  // Only what is counted is read, so no name, contact detail, note or value can slip through.
  const leads = await db.lead.findMany({ where: { campaignId, archivedAt: null }, select: { status: true, source: true, convertedOpportunity: { select: { stage: true } } } });
  const count = (values: string[]) => values.reduce<Record<string, number>>((totals, v) => ({ ...totals, [v]: (totals[v] ?? 0) + 1 }), {});
  return {
    campaignId, name: campaign.name, leads: leads.length,
    leadsByStatus: count(leads.map((l) => l.status)),
    leadsByChannel: count(leads.map((l) => channelOf(l.source))),
    wonDeals: leads.filter((l) => l.convertedOpportunity?.stage === "WON").length,
  };
}

export async function approvalStatus(db: PrismaClient, user: AuthUser, contentId?: string) {
  assertMay(user, "marketing.read");
  const requests = await db.approvalRequest.findMany({
    where: { action: CONTENT_PUBLISH, requestedBy: user.id, entityId: contentId }, orderBy: { createdAt: "desc" }, take: 50,
    select: { id: true, entityId: true, status: true, decisionNote: true, decidedAt: true, createdAt: true, payload: true },
  });
  return requests.map(({ payload, entityId, ...r }) => {
    const copy = copyOf(payload);
    return { approvalId: r.id, contentId: entityId, title: copy.title, status: r.status, note: r.decisionNote, askedAt: r.createdAt, decidedAt: r.decidedAt, changedSinceApproval: !!copy.voidedAt };
  });
}

export async function readPostDraft(db: PrismaClient, user: AuthUser, contentId: string) {
  assertMay(user, "marketing.read");
  const item = await ownItem(db, user, contentId);
  const last = await db.approvalRequest.findFirst({ where: { action: CONTENT_PUBLISH, entityId: contentId }, orderBy: { createdAt: "desc" }, select: { status: true, decisionNote: true, payload: true } });
  const copy = last && copyOf(last.payload);
  return {
    contentId, campaignId: item.campaignId, title: item.title, channel: item.channel, publishDate: item.publishDate?.toISOString().slice(0, 10) ?? null, status: item.status,
    lastSubmission: last && copy ? { status: last.status, note: last.decisionNote, text: copy.text, documentIds: copy.attachments.map((a) => a.documentId), files: copy.files } : null,
  };
}

/** Names and ids only, and only documents this user may open. */
export async function listCampaignDesigns(db: PrismaClient, user: AuthUser, campaignId: string) {
  assertMay(user, "documents.read");
  const saved = await db.auditLog.findMany({ where: { action: "marketing_agent.save_document", meta: { path: ["campaignId"], equals: campaignId } }, orderBy: { createdAt: "desc" }, take: 50, select: { entityId: true } });
  const documents = await db.document.findMany({
    where: { ...documentAccessFilter(user), id: { in: saved.flatMap((row) => (row.entityId ? [row.entityId] : [])) } },
    select: { id: true, title: true, category: true, createdAt: true },
  });
  return documents.map((d) => ({ documentId: d.id, title: d.title, kind: d.category, savedAt: d.createdAt }));
}

// ---- Saving ----------------------------------------------------------------------------------------------------

export type SaveDocumentInput = { agent: string; campaignId: string; kind: "research" | "plan" | "design" | "report"; title: string; filename: string; text?: string; base64?: string; /** A file sent as it is, by the upload route. */ bytes?: Uint8Array };

export async function saveAgentDocument(db: PrismaClient, user: AuthUser, input: SaveDocumentInput) {
  assertMay(user, "documents.write");
  await campaignFor(db, input.campaignId, false);
  if ([input.text, input.base64, input.bytes].filter((value) => value !== undefined).length !== 1) throw badRequest("Give either text or base64, not both");
  // Checked before decoding, so an oversized file is refused cheaply.
  if (input.base64 !== undefined && input.base64.length > Math.ceil(MAX_AGENT_FILE_BYTES / 3) * 4) throw badRequest(TOO_LARGE);
  const bytes = input.bytes ?? (input.text !== undefined ? new TextEncoder().encode(input.text) : new Uint8Array(Buffer.from(input.base64!, "base64")));
  if (bytes.length > (input.bytes ? MAX_UPLOAD_BYTES : MAX_AGENT_FILE_BYTES)) throw badRequest(TOO_LARGE);

  const roles = await db.role.findMany({ where: { name: { in: DOCUMENT_ROLES } }, select: { id: true } });
  const document = await uploadDocument(db, user, { filename: input.filename, bytes, title: input.title, category: `Marketing ${input.kind}`, visibility: "ROLES", roleIds: roles.map((r) => r.id) });
  await record(db, user, "save_document", "Document", document.id, { agent: input.agent, campaignId: input.campaignId });
  return { documentId: document.id, link: `/documents/${document.id}` };
}

export type SaveDraftInput = { agent: string; campaignId: string; contentId?: string; title: string; channel?: string; publishDate?: string };

export async function saveDraftContent(db: PrismaClient, user: AuthUser, input: SaveDraftInput) {
  assertMay(user, "marketing.write");
  await campaignFor(db, input.campaignId, true);
  const fields = { title: input.title, campaignId: input.campaignId, channel: input.channel, publishDate: input.publishDate ? new Date(input.publishDate) : undefined };
  let contentId = input.contentId;
  if (contentId) {
    const item = await ownItem(db, user, contentId);
    if (item.status !== "DRAFT") throw badRequest("Only a draft can be changed. This one has moved on.");
    await updateContent(db, user, contentId, fields);
  } else {
    contentId = (await createContent(db, user, { ...fields, status: "DRAFT" })).id;
  }
  await record(db, user, "save_draft", "ContentItem", contentId, { agent: input.agent, campaignId: input.campaignId });
  return { contentId, link: "/marketing/content" };
}

export type AgentApprovalInput = { agent: string; campaignId: string; contentId: string; text: string; documentIds?: string[]; files?: string[] };

export async function requestAgentApproval(db: PrismaClient, user: AuthUser, input: AgentApprovalInput) {
  assertMay(user, "marketing.write");
  await campaignFor(db, input.campaignId, true);
  const item = await ownItem(db, user, input.contentId);
  if (item.campaignId !== input.campaignId) throw badRequest("That content belongs to another campaign");
  const request = await requestContentApproval(db, user, input.contentId, input);
  await record(db, user, "request_approval", "ContentItem", input.contentId, { agent: input.agent, campaignId: input.campaignId, approvalId: request.id });
  return { approvalId: request.id, link: "/marketing/approvals" };
}

// ---- Server ----------------------------------------------------------------------------------------------------

/** Our own messages are safe to show; anything else could quote a query or a file. */
async function reply(run: () => Promise<unknown>) {
  try {
    return { content: [{ type: "text" as const, text: JSON.stringify(await run()) }] };
  } catch (error) {
    const message = error instanceof AppError ? error.message : error instanceof ZodError ? "Some fields are invalid" : "Something went wrong";
    if (!(error instanceof AppError)) console.error("Marketing tool error:", error instanceof Error ? error.name : "unknown");
    return { content: [{ type: "text" as const, text: message }], isError: true };
  }
}

/** "Pause all" on the Agents page stops the external team from saving too. */
async function unlessPaused<T>(db: PrismaClient, run: () => Promise<T>) {
  if (await teamPaused(db, "marketing")) throw conflict("The marketing agents are paused in Notify OS");
  return run();
}

export function marketingMcpServer(db: PrismaClient, user: AuthUser) {
  const server = new McpServer({ name: "notify-os-marketing", version: "1.0.0" });

  server.registerTool("list_launched_campaigns", { description: "Active campaigns: name, goal, channel, dates, budget and lead target.", inputSchema: z.object({}) },
    () => reply(() => listLaunchedCampaigns(db, user)));

  server.registerTool("campaign_results", { description: "Lead counts by status and by channel, and the number of won deals.", inputSchema: z.object({ campaignId: id }) },
    ({ campaignId }) => reply(() => campaignResults(db, user, campaignId)));

  server.registerTool("save_document", {
    description: "Save research, a plan, a design or a report with the marketing team's files, listed under Marketing, Agents. Send `text` for text files (.md, .txt, .csv) or `base64` for others, up to 3 MB.",
    inputSchema: z.object({
      agent, campaignId: id, kind: z.enum(["research", "plan", "design", "report"]), title: z.string().trim().min(1).max(200),
      filename: z.string().trim().min(1).max(200), text: z.string().optional(), base64: z.string().optional(),
    }),
  }, (input) => reply(() => unlessPaused(db, () => saveAgentDocument(db, user, input))));

  server.registerTool("save_draft_content", {
    description: "Add a Draft to the Content calendar, or change one of your own drafts by passing contentId. The post's text is not stored here: send it with request_content_approval.",
    inputSchema: z.object({ agent, campaignId: id, contentId: id.optional(), title: z.string().trim().min(1).max(200), channel: z.string().trim().max(80).optional(), publishDate: day.optional() }),
  }, (input) => reply(() => unlessPaused(db, () => saveDraftContent(db, user, input))));

  server.registerTool("request_content_approval", {
    description: "Ask a person to approve one of your drafts. It needs a channel and a publish date. `files` names large files a person must upload and post by hand.",
    inputSchema: z.object({ agent, campaignId: id, contentId: id, text: z.string().trim().min(1).max(20000), documentIds: z.array(id).max(10).optional(), files: z.array(z.string().trim().min(1).max(200)).max(20).optional() }),
  }, (input) => reply(() => unlessPaused(db, () => requestAgentApproval(db, user, input))));

  server.registerTool("approval_status", { description: "The decision and note on approvals you asked for. A note starting \"Changes requested:\" means edit and ask again.", inputSchema: z.object({ contentId: id.optional() }) },
    ({ contentId }) => reply(() => approvalStatus(db, user, contentId)));

  return server;
}
