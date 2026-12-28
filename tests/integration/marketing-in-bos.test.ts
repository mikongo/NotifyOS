import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { listAgents, runAgent } from "../../packages/services/src/agent-runner";
import { decideApproval } from "../../packages/services/src/approvals";
import { claudeMessages } from "../../packages/services/src/claude";
import { loadSessionUser } from "../../packages/services/src/identity";
import { createCampaign, createContent } from "../../packages/services/src/marketing";
import { requestAgentApproval, saveAgentDocument, saveDraftContent } from "../../packages/services/src/marketing-mcp";
import { reviseContent } from "../../packages/services/src/marketing-revision";
import { actingAgentsUser } from "../../packages/services/src/marketing-team";
import type { ModelRequest, ResponsesClient } from "../../packages/services/src/openai";
import { assertTestDatabase, makeUser, resetDatabase } from "../support/db";

const prisma = new PrismaClient();

async function actorFor(email: string, roles: string[]) {
  const user = await makeUser(prisma, email, roles);
  return (await loadSessionUser(prisma, user.id, user.sessionVersion))!;
}

/** Plays back one tool call per turn, then a reply. */
function scripted(calls: [string, object][]): ResponsesClient {
  let turn = 0;
  return async () => {
    const next = calls[turn++];
    return {
      output: next
        ? [{ type: "function_call", call_id: `call-${turn}`, name: next[0], arguments: JSON.stringify(next[1]) }]
        : [{ type: "message", content: [{ type: "output_text", text: "Done." }] }],
    };
  };
}

async function sentBack() {
  const admin = await actorFor("admin@example.test", ["SUPER_ADMIN"]);
  const campaign = await createCampaign(prisma, admin, { name: "Launch", status: "ACTIVE" });
  const agents = await actingAgentsUser(prisma);
  const { contentId } = await saveDraftContent(prisma, agents, { agent: "content-creator", campaignId: campaign.id, title: "Post", channel: "LinkedIn", publishDate: "2027-02-01" });
  const { approvalId } = await requestAgentApproval(prisma, agents, { agent: "content-creator", campaignId: campaign.id, contentId, text: "A very long post." });
  await decideApproval(prisma, admin, approvalId, { approved: false, note: "Changes requested: make it shorter" });
  return { admin, campaign, contentId };
}

beforeAll(() => assertTestDatabase());
beforeEach(() => resetDatabase(prisma));
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
afterAll(() => prisma.$disconnect());

describe("the marketing team inside Notify OS", () => {
  it("revises a post sent back for changes and asks again, and the same person can approve it", async () => {
    const { admin, campaign, contentId } = await sentBack();
    const result = await reviseContent(prisma, admin, contentId, scripted([
      ["read_post_draft", { contentId }],
      ["send_post_for_approval", { campaignId: campaign.id, contentId, text: "Shorter." }],
    ]));
    expect(result).toMatchObject({ applicable: true, resubmitted: true });
    const pending = await prisma.approvalRequest.findFirstOrThrow({ where: { entityId: contentId, status: "PENDING" }, include: { requester: true } });
    expect(pending.payload).toMatchObject({ text: "Shorter." });
    expect(pending.requester.name).toBe("Marketing agents");
    const read = await prisma.agentToolCall.findFirstOrThrow({ where: { tool: "read_post_draft" } });
    expect(read.status).toBe("EXECUTED");
    await decideApproval(prisma, admin, pending.id, { approved: true });
    expect((await prisma.contentItem.findUniqueOrThrow({ where: { id: contentId } })).status).toBe("SCHEDULED");
  });

  it("says so when the agent did not send a new version, and leaves people's posts alone", async () => {
    const { admin, contentId } = await sentBack();
    expect(await reviseContent(prisma, admin, contentId, scripted([]))).toMatchObject({ applicable: true, resubmitted: false, reply: "Done." });
    const own = await createContent(prisma, admin, { title: "Mine", status: "DRAFT" });
    expect(await reviseContent(prisma, admin, own.id, scripted([]))).toEqual({ applicable: false });
  });

  it("gives someone without marketing rights no way to write through an agent", async () => {
    const { campaign } = await sentBack();
    const finance = await actorFor("finance@example.test", ["FINANCE"]);
    await expect(runAgent(prisma, finance, { agentKey: "content-creator", message: "Save a draft" }, scripted([["save_post_draft", { campaignId: campaign.id, title: "Sneaky" }]]))).rejects.toMatchObject({ status: 403 });
    expect(await prisma.contentItem.count({ where: { title: "Sneaky" } })).toBe(0);
  });

  it("adds both teams of agents to a database that did not have them, on Claude", async () => {
    const admin = await actorFor("admin@example.test", ["SUPER_ADMIN"]);
    await prisma.agent.deleteMany();
    const agents = await listAgents(prisma, admin);
    expect(agents.filter((agent) => agent.model === "claude-opus-5-6").map((agent) => agent.key).sort()).toEqual(["application-writer", "applications-coordinator", "campaign-strategist", "content-creator", "creative-designer", "data-analyst", "market-researcher", "opportunity-analyst", "opportunity-scout", "winning-strategist"]);
  });

  it("needs the Anthropic key, and says so", async () => {
    const admin = await actorFor("admin@example.test", ["SUPER_ADMIN"]);
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    await expect(runAgent(prisma, admin, { agentKey: "content-creator", message: "Hello" })).rejects.toThrow("ANTHROPIC_API_KEY is not set");
  });

  it("keeps an uploaded design as a document that can be attached", async () => {
    const { campaign } = await sentBack();
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const saved = await saveAgentDocument(prisma, await actingAgentsUser(prisma), { agent: "creative-designer", campaignId: campaign.id, kind: "design", title: "Poster", filename: "poster.png", bytes: png });
    const version = await prisma.documentVersion.findFirstOrThrow({ where: { documentId: saved.documentId } });
    expect(version.mimeType).toBe("image/png");
  });
});

describe("talking to Claude", () => {
  const reply = (body: object) => new Response(JSON.stringify({ id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-6", usage: { input_tokens: 10, output_tokens: 5 }, ...body }), { headers: { "Content-Type": "application/json" } });
  const request: ModelRequest = { model: "claude-opus-5-6", instructions: "Be brief.", input: [{ role: "user", content: "Hi" }], tools: [{ type: "function", name: "marketing_campaigns", description: "d", parameters: { type: "object", properties: {} }, strict: false }] };

  it("turns tool use into calls, and sends the turn and its result back unchanged", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    const content = [{ type: "thinking", thinking: "", signature: "sig" }, { type: "tool_use", id: "toolu_1", name: "marketing_campaigns", input: {} }];
    const sent: { messages: unknown[]; tools?: unknown[]; tool_choice?: unknown }[] = [];
    vi.stubGlobal("fetch", async (_url: unknown, init: { body: string }) => {
      sent.push(JSON.parse(init.body));
      return reply(sent.length === 1 ? { content, stop_reason: "tool_use" } : { content: [{ type: "text", text: "None yet." }], stop_reason: "end_turn" });
    });
    const send = claudeMessages();
    const first = await send(request);
    expect(first.output.find((item) => item.type === "function_call")).toMatchObject({ call_id: "toolu_1", name: "marketing_campaigns", arguments: "{}" });

    // The runner offers no tools once the limit is reached; they stay declared but cannot be called.
    await send({ ...request, tools: [], input: [...request.input, ...first.output, { type: "function_call_output", call_id: "toolu_1", output: "[]" }] });
    expect(sent[1].messages).toEqual([
      { role: "user", content: "Hi" },
      { role: "assistant", content },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "[]" }] },
    ]);
    expect(sent[1].tools).toHaveLength(1);
    expect(sent[1].tool_choice).toEqual({ type: "none" });
  });

  it("reports a refusal instead of an empty answer", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    vi.stubGlobal("fetch", async () => reply({ content: [], stop_reason: "refusal" }));
    await expect(claudeMessages()(request)).rejects.toThrow("Claude declined");
  });
});
