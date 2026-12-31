import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { decideApproval } from "../../packages/services/src/approvals";
import { createOrganisation } from "../../packages/services/src/crm";
import { createOpportunity } from "../../packages/services/src/sales";
import { documentAccessFilter, listDocuments, listMarketingDrafts, searchDocuments, uploadDocument } from "../../packages/services/src/documents";
import { loadSessionUser } from "../../packages/services/src/identity";
import { createCampaign, createContent } from "../../packages/services/src/marketing";
import { marketingAgentWork } from "../../packages/services/src/marketing-agent-work";
import { documentsOverview } from "../../packages/services/src/overviews";
import { marketingMcpServer, MAX_AGENT_FILE_BYTES } from "../../packages/services/src/marketing-mcp";
import { makeMarketingKey, marketingAgentsFromKey } from "../../packages/services/src/marketing-team";
import { assertTestDatabase, makeUser, resetDatabase } from "../support/db";

const prisma = new PrismaClient();

async function actorFor(email: string, roles: string[]) {
  const user = await makeUser(prisma, email, roles);
  return (await loadSessionUser(prisma, user.id, user.sessionVersion))!;
}

async function setup() {
  const director = await actorFor("director@example.test", ["FOUNDER_DIRECTOR"]);
  const { key } = await makeMarketingKey(prisma, director);
  const agents = await marketingAgentsFromKey(prisma, key);
  const campaign = await createCampaign(prisma, director, { name: "Launch", status: "ACTIVE", budget: "5000.00" });
  const handler = createMcpHandler(() => marketingMcpServer(prisma, agents), { responseMode: "json" });

  async function rpc(method: string, params: object) {
    const response = await handler.fetch(new Request("http://localhost/api/v1/mcp", {
      method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }));
    const text = await response.text();
    return JSON.parse(text.startsWith("{") ? text : text.split("\n").find((line) => line.startsWith("data: "))!.slice(6)).result;
  }
  async function call(name: string, args: object) {
    const result = await rpc("tools/call", { name, arguments: args });
    const text: string = result.content[0].text;
    return { isError: !!result.isError, text, data: result.isError ? null : JSON.parse(text) };
  }
  return { director, agents, campaign, rpc, call };
}

beforeAll(() => assertTestDatabase());
beforeEach(() => resetDatabase(prisma));
afterAll(() => prisma.$disconnect());

describe("marketing MCP tools", () => {
  it("offers exactly the six tools", async () => {
    const { rpc } = await setup();
    const { tools } = await rpc("tools/list", {});
    expect(tools.map((t: { name: string }) => t.name).sort()).toEqual(["approval_status", "campaign_results", "list_launched_campaigns", "request_content_approval", "save_document", "save_draft_content"]);
  });

  it("returns counts, never a lead's details or a deal's value", async () => {
    const { director, campaign, call } = await setup();
    const organisation = await createOrganisation(prisma, director, { name: "Secretco" });
    const deal = await createOpportunity(prisma, director, { organisationId: organisation.id, title: "Secret deal", value: "987654.00" });
    await prisma.opportunity.update({ where: { id: deal.id }, data: { stage: "WON" } });
    await prisma.lead.create({ data: { name: "Jane Private", email: "jane@private.test", phone: "+254700111222", company: "Hidden Ltd", notes: "confidential", source: "LinkedIn ad from Jane", campaignId: campaign.id, convertedOpportunityId: deal.id } });
    await createCampaign(prisma, await actorFor("m@example.test", ["MARKETING"]), { name: "Later", status: "PLANNED" });

    const listed = await call("list_launched_campaigns", {});
    expect(listed.data.map((c: { name: string }) => c.name)).toEqual(["Launch"]);
    const results = await call("campaign_results", { campaignId: campaign.id });
    expect(results.data).toMatchObject({ leads: 1, leadsByStatus: { NEW: 1 }, leadsByChannel: { linkedin: 1 }, wonDeals: 1 });
    for (const secret of ["Jane", "private.test", "254700", "Hidden", "confidential", "Secret", "987654"]) expect(listed.text + results.text).not.toContain(secret);
  });

  it("saves a document for marketing roles only, not approved for AI, and records the agent", async () => {
    const { director, campaign, call } = await setup();
    const saved = await call("save_document", { agent: "market-researcher", campaignId: campaign.id, kind: "research", title: "Audience", filename: "audience.md", text: "# Audience" });
    const document = await prisma.document.findUniqueOrThrow({ where: { id: saved.data.documentId }, include: { roleAccess: { include: { role: true } } } });
    expect(document).toMatchObject({ approvedForAi: false, visibility: "ROLES", isHr: false });
    expect(document.roleAccess.map((r) => r.role.name).sort()).toEqual(["FOUNDER_DIRECTOR", "MARKETING", "MARKETING_LEAD"]);
    const finance = await actorFor("finance@example.test", ["FINANCE"]);
    const admin = await actorFor("gloria@example.test", ["SUPER_ADMIN"]);
    const canOpen = async (user: typeof finance) => !!(await prisma.document.findFirst({ where: { ...documentAccessFilter(user), id: document.id } }));
    expect([await canOpen(finance), await canOpen(admin), await canOpen(director)]).toEqual([false, true, true]);
    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: "marketing_agent.save_document" } });
    expect(log.meta).toEqual({ agent: "market-researcher", campaignId: campaign.id });

    const big = await call("save_document", { agent: "creative-designer", campaignId: campaign.id, kind: "design", title: "Big", filename: "big.txt", text: "a".repeat(MAX_AGENT_FILE_BYTES + 1) });
    expect(big).toMatchObject({ isError: true });
    expect(big.text).toContain("at most 3 MB");
  });

  it("keeps the agents' files off the Documents page, and lists them under Marketing instead", async () => {
    const { director, campaign, call } = await setup();
    const { documentId } = (await call("save_document", { agent: "market-researcher", campaignId: campaign.id, kind: "research", title: "Audience", filename: "audience.md", text: "Walrus fans" })).data;
    const own = await uploadDocument(prisma, director, { filename: "guide.txt", bytes: new TextEncoder().encode("Walrus guide"), title: "Guide" });
    const ids = (rows: { id: string }[]) => rows.map((row) => row.id).sort();

    expect(ids(await listDocuments(prisma, director))).toEqual([own.id]);
    const overview = await documentsOverview(prisma, director);
    expect(overview.total).toBe(1);
    expect(ids(overview.recent)).toEqual([own.id]);
    expect((await searchDocuments(prisma, director, { query: "walrus" })).results.map((r) => r.documentId)).toEqual([own.id]);
    expect((await searchDocuments(prisma, director, { query: "audience" })).named).toEqual([]);

    // Still there to open and to attach to a post, for those who may.
    expect(ids(await listMarketingDrafts(prisma, director))).toEqual([documentId]);
    expect(ids(await listDocuments(prisma, director, { withMarketingDrafts: true }))).toEqual([documentId, own.id].sort());
    expect(await listMarketingDrafts(prisma, await actorFor("finance@example.test", ["FINANCE"]))).toEqual([]);
  });

  it("only touches its own drafts, on active campaigns", async () => {
    const { director, campaign, call } = await setup();
    const planned = await createCampaign(prisma, director, { name: "Later", status: "PLANNED" });
    const theirs = await createContent(prisma, director, { title: "Theirs", status: "DRAFT", campaignId: campaign.id });
    const draft = { agent: "content-creator", campaignId: campaign.id, title: "Ours" };

    expect((await call("save_draft_content", { ...draft, campaignId: planned.id })).text).toBe("That campaign is not Active");
    expect((await call("save_draft_content", { ...draft, contentId: theirs.id })).isError).toBe(true);
    expect((await call("request_content_approval", { agent: "content-creator", campaignId: campaign.id, contentId: theirs.id, text: "x" })).isError).toBe(true);
    const made = await call("save_draft_content", draft);
    await call("save_draft_content", { ...draft, contentId: made.data.contentId, title: "Ours, edited" });
    expect(await prisma.contentItem.findUniqueOrThrow({ where: { id: made.data.contentId } })).toMatchObject({ title: "Ours, edited", status: "DRAFT" });
  });

  it("asks for approval, reports the decision, and fills the agent cards", async () => {
    const { director, campaign, call } = await setup();
    const made = await call("save_draft_content", { agent: "content-creator", campaignId: campaign.id, title: "Teaser", channel: "Instagram", publishDate: "2027-01-15" });
    const asked = await call("request_content_approval", { agent: "content-creator", campaignId: campaign.id, contentId: made.data.contentId, text: "Soon", files: ["teaser.mp4"] });
    expect(asked.isError).toBe(false);

    let cards = (await marketingAgentWork(prisma, director, campaign.id))!;
    expect(cards["content-creator"]).toMatchObject({ status: "needs-you", work: [{ title: "Teaser", note: "Waiting for approval", href: "/marketing/approvals" }] });
    expect(cards["data-analyst"]).toEqual({ status: "ready", work: [] });

    await decideApproval(prisma, director, asked.data.approvalId, { approved: false, note: "Changes requested: warmer" });
    const status = await call("approval_status", {});
    expect(status.data).toMatchObject([{ status: "REJECTED", note: "Changes requested: warmer", title: "Teaser" }]);
    cards = (await marketingAgentWork(prisma, director, campaign.id))!;
    expect(cards["content-creator"].status).toBe("done");
  });
});
