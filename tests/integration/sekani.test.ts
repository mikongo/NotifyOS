import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { forgetMemories, memorySummary, recallMemories, resetMemorySearchCache } from "../../packages/services/src/agent-memory";
import { runAgent } from "../../packages/services/src/agent-runner";
import type { Embedder } from "../../packages/services/src/embeddings";
import { loadSessionUser } from "../../packages/services/src/identity";
import type { ModelRequest, ModelResponse, ResponsesClient } from "../../packages/services/src/openai";
import { createTask } from "../../packages/services/src/projects";
import { sekaniCheckIn } from "../../packages/services/src/sekani";
import { applyRetention, updateRetentionPolicy } from "../../packages/services/src/settings";
import { assertTestDatabase, makeUser, resetDatabase } from "../support/db";

const prisma = new PrismaClient();
async function actorFor(email: string, roles: string[], name?: string) {
  const user = await makeUser(prisma, email, roles);
  if (name) await prisma.user.update({ where: { id: user.id }, data: { name } });
  return (await loadSessionUser(prisma, user.id, user.sessionVersion))!;
}
type Actor = Awaited<ReturnType<typeof actorFor>>;
let lee: Actor, gloria: Actor, member: Actor, marketer: Actor;

const USAGE = { input_tokens: 100, output_tokens: 20 };
const say = (text: string): ModelResponse => ({ output: [{ type: "message", content: [{ type: "output_text", text }] }], usage: USAGE });
const call = (name: string, args: unknown): ModelResponse => ({ output: [{ type: "function_call", call_id: "call-1", name, arguments: JSON.stringify(args) }], usage: USAGE });
function scripted(...replies: ModelResponse[]) {
  const requests: ModelRequest[] = [];
  const client: ResponsesClient = async (request) => { requests.push(JSON.parse(JSON.stringify(request))); return replies.shift() ?? say("Finished"); };
  return { client, requests };
}
const lastToolOutput = (request: ModelRequest) => JSON.parse(String(request.input.filter((item) => item.type === "function_call_output").at(-1)?.output));

/** A stand-in for OpenAI embeddings: one dimension per topic, so texts about the same thing are similar. */
const TOPICS = ["invoice", "acme", "leave", "tour", "budget", "lion", "deploy", "partner"];
const embedded: string[] = [];
const embedder: Embedder = async (texts) => texts.map((text) => {
  embedded.push(text);
  const lower = text.toLowerCase();
  return [...TOPICS.map((topic) => (lower.includes(topic) ? 1 : 0)), 0.01];
});

beforeAll(() => assertTestDatabase());
afterAll(() => prisma.$disconnect());
beforeEach(async () => {
  await resetDatabase(prisma);
  resetMemorySearchCache();
  embedded.length = 0;
  lee = await actorFor("lee@example.test", ["SUPER_ADMIN"], "Lee Mwangi");
  gloria = await actorFor("gloria@example.test", ["SUPER_ADMIN"], "Gloria Wanyaga");
  member = await actorFor("member@example.test", ["TEAM_MEMBER"]);
  marketer = await actorFor("marketer@example.test", ["MARKETING"]);
});

describe("Sekani's memory", () => {
  it("remembers a finished turn and brings it back in a later conversation", async () => {
    const first = await runAgent(prisma, lee, { agentKey: "guide", message: "Remind me how the Acme invoice gets approved" }, scripted(say("Someone else approves it on the Approvals page.")).client, { embedder });
    expect(await prisma.agentMemory.count({ where: { userId: lee.id } })).toBe(1);
    const saved = await prisma.agentMemory.findUniqueOrThrow({ where: { runId: first.id } });
    expect(saved).toMatchObject({ agentKey: "guide", conversationId: first.conversationId });
    expect(saved.text).toContain("Acme invoice");

    const { client, requests } = scripted(say("Yes, it was approved."));
    await runAgent(prisma, lee, { agentKey: "guide", message: "Did that Acme invoice go through?" }, client, { embedder });
    expect(requests[0].instructions).toContain("You remember these earlier conversations");
    expect(requests[0].instructions).toContain("Remind me how the Acme invoice gets approved");
  });

  it("leaves out the current conversation, which is already in the history", async () => {
    const first = await runAgent(prisma, lee, { agentKey: "guide", message: "Tell me about the Acme invoice" }, scripted(say("Here it is.")).client, { embedder });
    const { client, requests } = scripted(say("Still here."));
    await runAgent(prisma, lee, { agentKey: "guide", message: "And the Acme invoice total?", conversationId: first.conversationId }, client, { embedder });
    expect(requests[0].instructions).not.toContain("You remember these earlier conversations");
  });

  it("never recalls someone else's conversations, Super Admins included", async () => {
    await runAgent(prisma, gloria, { agentKey: "guide", message: "My leave plans for the Acme trip" }, scripted(say("Noted.")).client, { embedder });
    const { client, requests } = scripted(say("Nothing on that."));
    await runAgent(prisma, lee, { agentKey: "guide", message: "What are the leave plans for the Acme trip?" }, client, { embedder });
    expect(requests[0].instructions).not.toContain("My leave plans");
    expect((await recallMemories(prisma, lee.id, "leave Acme", { embedder })).map((memory) => memory.text).join(" ")).not.toContain("My leave plans");
    expect(await recallMemories(prisma, gloria.id, "leave Acme", { embedder })).toHaveLength(1);
  });

  it("ignores loosely related memories and ranks the closest first", async () => {
    await runAgent(prisma, lee, { agentKey: "guide", message: "Plan the marketing budget" }, scripted(say("Done.")).client, { embedder });
    await runAgent(prisma, lee, { agentKey: "guide", message: "Explain the lion logo" }, scripted(say("It is the brand.")).client, { embedder });
    const found = await recallMemories(prisma, lee.id, "What about the budget?", { embedder });
    expect(found).toHaveLength(1);
    expect(found[0].text).toContain("marketing budget");
  });

  it("is not built from work done for another agent, and answers even if memory fails", async () => {
    const { client } = scripted(call("ask_agent", { agent: "finance", question: "Is the Acme invoice paid?" }), say("Paid."), say("Finance says it is paid."));
    await runAgent(prisma, lee, { agentKey: "executive", message: "Ask finance about Acme" }, client, { embedder });
    expect(await prisma.agentMemory.count()).toBe(1);

    const broken: Embedder = async () => { throw new Error("embeddings down"); };
    const run = await runAgent(prisma, lee, { agentKey: "guide", message: "Hello" }, scripted(say("Hi Lee")).client, { embedder: broken });
    expect(run.output).toBe("Hi Lee");
  });

  it("lets a person see and clear what is remembered, and retention clears it too", async () => {
    await runAgent(prisma, lee, { agentKey: "guide", message: "Acme invoice" }, scripted(say("Ok")).client, { embedder });
    await runAgent(prisma, gloria, { agentKey: "guide", message: "Partner follow-up" }, scripted(say("Ok")).client, { embedder });
    expect((await memorySummary(prisma, lee.id)).count).toBe(1);
    expect(await forgetMemories(prisma, lee.id)).toEqual({ removed: 1 });
    expect(await prisma.agentMemory.count({ where: { userId: gloria.id } })).toBe(1);

    await updateRetentionPolicy(prisma, lee, { agentConversationDays: 30 });
    await applyRetention(prisma, new Date(Date.now() + 31 * 86400000));
    expect(await prisma.agentMemory.count()).toBe(0);
  });
});

describe("the Guide agent", () => {
  it("knows which page the person is on", async () => {
    const { client, requests } = scripted(say("This is the bank page."));
    await runAgent(prisma, lee, { agentKey: "guide", message: "What does this page do?", page: "/finance/bank" }, client, { embedder: null });
    expect(requests[0].instructions).toContain("on the Finance page (/finance/bank)");
    expect(requests[0].instructions).toContain("Bank: import a statement");
  });

  it("explains a feature from the guide, saying when the person cannot open it", async () => {
    const { client, requests } = scripted(call("explain_feature", { query: "invoices" }), say("Finance handles invoices."));
    await runAgent(prisma, marketer, { agentKey: "guide", message: "What are invoices?" }, client, { embedder: null });
    expect(lastToolOutput(requests[1])).toMatchObject({ result: { features: [{ key: "finance", canOpen: false }] } });
  });

  it("recalls the person's own past conversations through its tool", async () => {
    await runAgent(prisma, lee, { agentKey: "guide", message: "We talked about the deploy checklist" }, scripted(say("Yes.")).client, { embedder });
    const { client, requests } = scripted(call("recall_conversations", { query: "deploy" }), say("You asked about the checklist."));
    await runAgent(prisma, lee, { agentKey: "guide", message: "What did I ask before?" }, client, { embedder });
    expect(lastToolOutput(requests[1]).result.memories[0].text).toContain("deploy checklist");
  });

  it("says memory is off when there are no embeddings", async () => {
    const { client, requests } = scripted(call("recall_conversations", { query: "anything" }), say("I cannot remember."));
    await runAgent(prisma, lee, { agentKey: "guide", message: "What did I ask before?" }, client, { embedder: null });
    expect(lastToolOutput(requests[1]).result).toMatchObject({ available: false });
  });
});

describe("Sekani's check-in", () => {
  it("names what is overdue, due soon and waiting, and the last conversation", async () => {
    const now = new Date("2026-12-17T06:00:00Z"); // 09:00 in Nairobi
    await createTask(prisma, lee, { title: "Send the Acme proposal", assigneeId: lee.id, dueDate: new Date("2026-12-15T00:00:00Z") });
    await createTask(prisma, lee, { title: "Call the bank", assigneeId: lee.id, dueDate: new Date("2026-12-17T00:00:00Z") });
    await createTask(prisma, lee, { title: "Review the budget", assigneeId: lee.id, dueDate: new Date("2026-12-18T00:00:00Z") });
    await createTask(prisma, lee, { title: "Next month", assigneeId: lee.id, dueDate: new Date("2027-01-20T00:00:00Z") });
    await createTask(prisma, lee, { title: "Done already", assigneeId: lee.id, dueDate: new Date("2026-12-10T00:00:00Z"), status: "DONE" });
    await createTask(prisma, gloria, { title: "Gloria's own", assigneeId: gloria.id, dueDate: new Date("2026-12-10T00:00:00Z") });
    const approval = () => ({ action: "invoice.issue", entityType: "Invoice", entityId: crypto.randomUUID(), summary: "Issue invoice", payload: {} });
    await prisma.approvalRequest.create({ data: { ...approval(), requestedBy: gloria.id } });
    await prisma.approvalRequest.create({ data: { ...approval(), requestedBy: lee.id } });
    await runAgent(prisma, lee, { agentKey: "finance", message: "How is cash this month?" }, scripted(say("Fine.")).client, { embedder: null });

    const checkIn = await sekaniCheckIn(prisma, lee, now);
    expect(checkIn).toMatchObject({ greeting: "Good morning", firstName: "Lee", overdueCount: 1, approvalsWaiting: 1 });
    expect(checkIn.overdue.map((task) => task.title)).toEqual(["Send the Acme proposal"]);
    expect(checkIn.dueSoon.map((task) => [task.title, task.when])).toEqual([["Call the bank", "today"], ["Review the budget", "tomorrow"]]);
    expect(checkIn.lastConversation).toMatchObject({ agentName: "Finance", topic: "How is cash this month?" });
    expect(checkIn.suggestions).toContain("Help me plan my overdue tasks");
  });

  it("shows nothing outside the person's role", async () => {
    const checkIn = await sekaniCheckIn(prisma, member, new Date("2026-12-17T15:00:00Z"));
    expect(checkIn).toMatchObject({ greeting: "Good evening", firstName: null, overdueCount: 0, approvalsWaiting: 0, lastConversation: null });
  });
});
