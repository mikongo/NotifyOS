import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { confirmToolCall, listRuns, runAgent } from "../../packages/services/src/agent-runner";
import { AGENT_TOOLS, LEAVES_A_DRAFT, OUTSIDE_TEXT } from "../../packages/services/src/agent-tools";
import { agentControls, centsLeftToday, recordSpend, setAgentControls, spentToday } from "../../packages/services/src/ai-spend";
import { audit } from "../../packages/services/src/audit";
import { loadSessionUser } from "../../packages/services/src/identity";
import type { ModelRequest, ModelResponse, ResponsesClient } from "../../packages/services/src/openai";
import { businessPulse } from "../../packages/services/src/sekani-monitor";
import { setTeamPaused, teamPaused } from "../../packages/services/src/team-board";
import { assertTestDatabase, makeUser, resetDatabase } from "../support/db";

const prisma = new PrismaClient();
async function actorFor(email: string, roles: string[]) {
  const user = await makeUser(prisma, email, roles);
  return (await loadSessionUser(prisma, user.id, user.sessionVersion))!;
}
type Actor = Awaited<ReturnType<typeof actorFor>>;
let founder: Actor, admin: Actor;

const USAGE = { input_tokens: 1000, output_tokens: 100 };
const say = (text: string): ModelResponse => ({ output: [{ type: "message", content: [{ type: "output_text", text }] }], usage: USAGE });
const call = (name: string, args: unknown): ModelResponse => ({ output: [{ type: "function_call", call_id: crypto.randomUUID(), name, arguments: JSON.stringify(args) }], usage: USAGE });
function scripted(...replies: ModelResponse[]) {
  const requests: ModelRequest[] = [];
  const client: ResponsesClient = async (request) => { requests.push(JSON.parse(JSON.stringify(request))); return replies.shift() ?? say("Finished"); };
  return { client, requests };
}
const ask = (user: Actor, client: ResponsesClient, conversationId?: string) => runAgent(prisma, user, { agentKey: "guide", message: "What is new?", conversationId }, client, { embedder: null });

beforeAll(() => assertTestDatabase());
afterAll(() => prisma.$disconnect());
beforeEach(async () => {
  await resetDatabase(prisma);
  founder = await actorFor("founder@example.test", ["FOUNDER_DIRECTOR"]);
  admin = await actorFor("admin@example.test", ["SUPER_ADMIN"]);
});

describe("instructions planted in outside text", () => {
  const planted = () => call("create_task", { title: "Pay the attacker" });

  it("change nothing until the person presses Confirm", async () => {
    const { client } = scripted(call("list_emails", {}), planted(), say("Waiting"));
    const run = await ask(founder, client);
    const asked = run.toolCalls.find((item) => item.tool === "create_task")!;
    expect(asked.status).toBe("AWAITING_CONFIRMATION");
    expect(await prisma.task.count()).toBe(0);
    await confirmToolCall(prisma, founder, asked.id, { confirmed: false });
    expect(await prisma.task.count()).toBe(0);
  });

  it("still wait in a later message of the same conversation", async () => {
    const first = await ask(founder, scripted(call("list_emails", {}), say("Two emails")).client);
    const later = await ask(founder, scripted(planted(), say("Waiting")).client, first.conversationId);
    expect(later.toolCalls[0].status).toBe("AWAITING_CONFIRMATION");
    expect(await prisma.task.count()).toBe(0);
  });

  it("do not slow down a request that read nothing from outside", async () => {
    const run = await ask(founder, scripted(call("create_task", { title: "Call the bank" }), say("Done")).client);
    expect(run.toolCalls[0].status).toBe("EXECUTED");
    expect(await prisma.task.count()).toBe(1);
  });

  it("name only real tools in both lists, and every exempt one is level 2", () => {
    const levels = new Map(AGENT_TOOLS.map((tool) => [tool.name, tool.level]));
    for (const name of OUTSIDE_TEXT) expect(levels.get(name), name).toBe(1);
    for (const name of LEAVES_A_DRAFT) expect(levels.get(name), name).toBe(2);
  });
});

describe("the daily limit", () => {
  it("is USD 1 until an admin changes it, and the change is audited", async () => {
    expect(await agentControls(prisma)).toMatchObject({ dailyCapUsd: "1.00", spentUsd: "0.00", reached: false });
    await setAgentControls(prisma, admin, { dailyCapUsd: "2.5" });
    expect(await agentControls(prisma)).toMatchObject({ dailyCapUsd: "2.50" });
    expect(await prisma.auditLog.count({ where: { action: "agents.daily_cap", actorId: admin.id } })).toBe(1);
  });

  it("counts voice and search costs too, and refuses the next run before calling the model", async () => {
    await setAgentControls(prisma, admin, { dailyCapUsd: "1" });
    await recordSpend(prisma, "read-aloud", "voice", "1.00");
    const { client, requests } = scripted(say("Hi"));
    await expect(ask(founder, client)).rejects.toMatchObject({ code: "daily_cap", status: 409 });
    expect(requests).toHaveLength(0);
    expect(await prisma.agentRun.count()).toBe(0);
  });

  it("leaves an online session only what is left of the day", async () => {
    expect(await centsLeftToday(prisma)).toBe(100);
    await recordSpend(prisma, "read-aloud", "voice", "0.705");
    expect(await centsLeftToday(prisma)).toBe(29);
    await recordSpend(prisma, "read-aloud", "voice", "5.00");
    expect(await centsLeftToday(prisma)).toBe(1);
  });

  it("stops a run part way, and reports it as failed with its cost", async () => {
    await recordSpend(prisma, "read-aloud", "voice", "0.9999");
    await expect(ask(founder, scripted(call("my_check_in", {}), say("Never reached")).client)).rejects.toMatchObject({ code: "daily_cap" });
    const run = await prisma.agentRun.findFirstOrThrow();
    expect(run).toMatchObject({ status: "FAILED", inputTokens: 1000 });
    expect(run.error).toContain("spending limit");
  });

  it("starts again at midnight in Nairobi, and counts a model with no known price", async () => {
    const at = (iso: string, costUsd: string | null) => prisma.agent.findUniqueOrThrow({ where: { key: "guide" } }).then((agent) => prisma.agentRun.create({
      data: { agentId: agent.id, userId: founder.id, conversationId: crypto.randomUUID(), input: "x", model: "unknown", status: "COMPLETED", costUsd, inputTokens: costUsd ? 0 : 1_000_000, startedAt: new Date(iso) } }));
    await at("2026-12-30T20:59:00Z", "5.00");
    await at("2026-12-30T21:01:00Z", "1.00");
    await at("2026-12-31T09:00:00Z", null);
    expect((await spentToday(prisma, new Date("2026-12-31T12:00:00Z"))).toFixed(2)).toBe("5.00");
  });
});

it("stops an agent that keeps asking for the same thing, and makes it answer", async () => {
  const same = () => call("my_check_in", {});
  const { client, requests } = scripted(same(), same(), same(), same(), say("Here it is"));
  const run = await ask(founder, client);
  expect(run.output).toBe("Here it is");
  expect(run.toolCalls).toHaveLength(3);
  expect(requests.at(-1)!.tools).toEqual([]);
});

describe("pausing every agent", () => {
  it("stops new runs, team agents and waiting actions, and resuming brings them back", async () => {
    const run = await ask(founder, scripted(call("list_emails", {}), call("create_task", { title: "Later" }), say("Waiting")).client);
    const waiting = run.toolCalls.find((item) => item.status === "AWAITING_CONFIRMATION")!;
    await setAgentControls(prisma, admin, { paused: true });
    await expect(ask(founder, scripted(say("Hi")).client)).rejects.toThrow("All agents are paused");
    await expect(confirmToolCall(prisma, founder, waiting.id, { confirmed: true })).rejects.toThrow("All agents are paused");
    expect(await teamPaused(prisma, "marketing")).toBe(true);
    await expect(setTeamPaused(prisma, admin, "marketing", false)).rejects.toThrow("All agents are paused");
    expect(await prisma.task.count()).toBe(0);
    await setAgentControls(prisma, admin, { paused: false });
    expect(await teamPaused(prisma, "marketing")).toBe(false);
    await expect(confirmToolCall(prisma, founder, waiting.id, { confirmed: true })).resolves.toMatchObject({ status: "EXECUTED" });
  });

  it("stops a run that is already under way before it changes anything", async () => {
    const client: ResponsesClient = async () => { await setAgentControls(prisma, admin, { paused: true }); return call("create_task", { title: "Too late" }); };
    await expect(ask(founder, client)).rejects.toThrow("All agents are paused");
    expect(await prisma.task.count()).toBe(0);
    expect(await prisma.agentRun.findFirstOrThrow()).toMatchObject({ status: "FAILED" });
  });
});

it("reports an interrupted run as failed, and leaves a fresh one alone", async () => {
  const agent = await prisma.agent.findUniqueOrThrow({ where: { key: "guide" } });
  const add = (minutes: number) => prisma.agentRun.create({ data: { agentId: agent.id, userId: founder.id, conversationId: crypto.randomUUID(), input: `${minutes}`, model: agent.model, startedAt: new Date(Date.now() - minutes * 60_000) } });
  await add(20);
  await add(2);
  const runs = await listRuns(prisma, founder);
  expect(runs.find((run) => run.input === "20")).toMatchObject({ status: "FAILED" });
  expect(runs.find((run) => run.input === "2")).toMatchObject({ status: "RUNNING" });
  expect(await businessPulse(prisma, admin)).toBeTruthy();
});

describe("the audit log", () => {
  it("cannot be changed, deleted or emptied, even directly in the database", async () => {
    await audit(prisma, { actorId: founder.id, action: "test.entry", entity: "Test", entityId: "1" });
    await expect(prisma.auditLog.updateMany({ data: { action: "test.other" } })).rejects.toThrow("cannot be changed");
    await expect(prisma.auditLog.updateMany({ data: { actorId: null } })).rejects.toThrow("cannot be changed");
    await expect(prisma.auditLog.deleteMany()).rejects.toThrow("cannot be changed");
    await expect(prisma.$executeRawUnsafe('TRUNCATE "AuditLog"')).rejects.toThrow("cannot be changed");
    expect(await prisma.auditLog.count({ where: { action: "test.entry" } })).toBe(1);
  });

  it("keeps its entries when a user is deleted", async () => {
    const gone = await makeUser(prisma, "gone@example.test", []);
    await audit(prisma, { actorId: gone.id, action: "test.gone", entity: "Test", entityId: "1" });
    await prisma.user.delete({ where: { id: gone.id } });
    expect(await prisma.auditLog.findFirstOrThrow({ where: { action: "test.gone" } })).toMatchObject({ actorId: null });
  });
});
