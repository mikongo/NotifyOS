import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { confirmToolCall, listRuns, runAgent, updateAgent } from "../../packages/services/src/agent-runner";
import { loadSessionUser } from "../../packages/services/src/identity";
import type { ModelRequest } from "../../packages/services/src/openai";
import { liveTool, saveLiveTurn, startLive } from "../../packages/services/src/sekani-live";
import { saveAddress } from "../../packages/services/src/sekani-voice";
import { assertTestDatabase, makeUser, resetDatabase } from "../support/db";

const prisma = new PrismaClient();
async function actorFor(email: string, roles: string[]) {
  const user = await makeUser(prisma, email, roles);
  return (await loadSessionUser(prisma, user.id, user.sessionVersion))!;
}
type Actor = Awaited<ReturnType<typeof actorFor>>;
let sales: Actor, other: Actor, admin: Actor;
const savedKey = process.env.OPENAI_API_KEY;

/** Keeps the session each call was opened with. */
function voice() {
  const sessions: { instructions: string; tools: { name: string }[] }[] = [];
  const fetcher = (async (_url: string, init: RequestInit) => { sessions.push(JSON.parse(String((init.body as FormData).get("session")))); return new Response("v=0 answer"); }) as unknown as typeof fetch;
  return { fetcher, sessions };
}
const start = (user: Actor, extra: { conversationId?: string } = {}, call = voice()) => startLive(prisma, user, { sdp: "v=0", page: "/ai", ...extra }, call.fetcher);

beforeAll(() => assertTestDatabase());
afterAll(() => prisma.$disconnect());
afterEach(() => { if (savedKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = savedKey; });
beforeEach(async () => {
  process.env.OPENAI_API_KEY = "test-key";
  await resetDatabase(prisma);
  sales = await actorFor("sales@example.test", ["BUSINESS_DEVELOPMENT"]);
  other = await actorFor("other@example.test", ["BUSINESS_DEVELOPMENT"]);
  admin = await actorFor("admin@example.test", ["SUPER_ADMIN"]);
});

describe("starting to talk", () => {
  it("gives the voice Sekani's character, the person's own word and only their tools", async () => {
    await saveAddress(prisma, sales.id, "SIR");
    const call = voice();
    const live = await start(sales, {}, call);
    expect(live.sdp).toBe("v=0 answer");
    const [session] = call.sessions;
    expect(session.instructions).toContain('Address this person as "sir"');
    expect(session.instructions).toContain("Think for yourself");
    expect(session.instructions).toContain("never guess them");
    expect(session.tools.map((tool) => tool.name)).toContain("my_check_in");
    expect(JSON.stringify(session)).not.toContain(sales.email);
  });

  it("is refused without the role, the key, the agent or the budget", async () => {
    const member = await actorFor("member@example.test", ["TEAM_MEMBER"]);
    await expect(start(member)).rejects.toMatchObject({ status: 403 });
    await updateAgent(prisma, admin, "guide", { monthlyBudgetUsd: "0" });
    await expect(start(sales)).rejects.toThrow("budget");
    await updateAgent(prisma, admin, "guide", { monthlyBudgetUsd: null, enabled: false });
    await expect(start(sales)).rejects.toThrow("turned off");
    delete process.env.OPENAI_API_KEY;
    await expect(start(sales)).rejects.toMatchObject({ code: "not_configured" });
    expect(await prisma.agentRun.count()).toBe(0);
  });

  it("carries on where a dropped conversation stopped, for its owner only", async () => {
    const first = await start(sales);
    await saveLiveTurn(prisma, sales, first.runId, { you: "I want to talk about Naivasha", sekani: "Go on, I am listening" }, null);
    const again = voice();
    await start(sales, { conversationId: first.conversationId }, again);
    expect(again.sessions[0].instructions).toContain("Naivasha");
    const stranger = voice();
    await start(other, { conversationId: first.conversationId }, stranger);
    expect(stranger.sessions[0].instructions).not.toContain("Naivasha");
  });
});

describe("while talking", () => {
  it("keeps one growing record, with its cost", async () => {
    const { runId } = await start(sales);
    const usage = { textIn: 1000, audioIn: 0, cachedTextIn: 0, cachedAudioIn: 0, textOut: 0, audioOut: 1000 };
    await Promise.all([saveLiveTurn(prisma, sales, runId, { you: "How are we doing?", usage }, null), saveLiveTurn(prisma, sales, runId, { sekani: "Better than last week.", usage }, null)]);
    const [run] = await listRuns(prisma, sales);
    expect(run).toMatchObject({ input: "How are we doing?", source: "VOICE", status: "COMPLETED", inputTokens: 2000, outputTokens: 2000, costUsd: "0.136000" });
    expect(run.output).toContain("They said: How are we doing?");
    expect(run.output).toContain("You said: Better than last week.");
  });

  it("remembers the conversation when it ends", async () => {
    const { runId } = await start(sales);
    const embedder = async (texts: string[]) => texts.map(() => [1, 0, 0]);
    await saveLiveTurn(prisma, sales, runId, { you: "I had a hard day" }, embedder);
    expect(await prisma.agentMemory.count()).toBe(0);
    await saveLiveTurn(prisma, sales, runId, { ended: true }, embedder);
    expect(await prisma.agentMemory.count({ where: { userId: sales.id } })).toBe(1);
  });

  it("never touches someone else's conversation, or one that is over", async () => {
    const { runId } = await start(sales);
    for (const user of [other, admin]) {
      await expect(saveLiveTurn(prisma, user, runId, { you: "x" }, null)).rejects.toMatchObject({ status: 404 });
      await expect(liveTool(prisma, user, runId, { name: "my_check_in", arguments: "{}" })).rejects.toMatchObject({ status: 404 });
    }
    await prisma.agentRun.update({ where: { id: runId }, data: { startedAt: new Date(Date.now() - 2 * 3600_000) } });
    await expect(liveTool(prisma, sales, runId, { name: "my_check_in", arguments: "{}" })).rejects.toMatchObject({ status: 404 });
  });

  it("looks things up at once, but a change still waits for a press", async () => {
    const { runId } = await start(sales);
    expect(JSON.parse((await liveTool(prisma, sales, runId, { name: "my_check_in", arguments: "{}" })).output).status).toBe("done");
    const asked = await liveTool(prisma, sales, runId, { name: "create_task", arguments: JSON.stringify({ title: "Said out loud" }) });
    expect(JSON.parse(asked.output).status).toBe("awaiting_confirmation");
    expect(asked.toolCalls).toHaveLength(1);
    expect(await prisma.task.count()).toBe(0);
    await expect(confirmToolCall(prisma, sales, asked.toolCalls[0].id, { confirmed: true })).resolves.toMatchObject({ status: "EXECUTED" });
    expect(await prisma.task.count({ where: { title: "Said out loud" } })).toBe(1);
  });

  it("refuses a tool the browser names that Sekani does not have", async () => {
    const { runId } = await start(sales);
    const asked = await liveTool(prisma, sales, runId, { name: "record_payment", arguments: "{}" });
    expect(JSON.parse(asked.output).status).toBe("denied");
    expect(asked.toolCalls[0].status).toBe("DENIED");
  });
});

it("asks for reasoning when typing to Sekani, and gives other agents none of its character", async () => {
  const requests: ModelRequest[] = [];
  const client = async (request: ModelRequest) => { requests.push(request); return { output: [{ type: "message", content: [{ type: "output_text", text: "Yes" }] }] }; };
  await runAgent(prisma, sales, { agentKey: "guide", message: "Should we hire?" }, client);
  await runAgent(prisma, sales, { agentKey: "crm", message: "Any leads?" }, client);
  expect(requests[0].reasoning).toEqual({ effort: "medium" });
  expect(requests[0].instructions).toContain("Think for yourself");
  expect(requests[1].reasoning).toBeUndefined();
  expect(requests[1].instructions).not.toContain("Think for yourself");
});
