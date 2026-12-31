import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Prisma, PrismaClient } from "@prisma/client";
import { canUseAgent } from "../../packages/services/src/agent-registry";
import { runAgent, toolsFor } from "../../packages/services/src/agent-runner";
import { decideApproval, listApprovals, requestApproval } from "../../packages/services/src/approvals";
import {
  answerTransfer, getFunding, markSubmitted, offerTransfer, planDates, pursue, recordResult, requestFundingApproval, saveAnalysis, saveDraft, saveOpportunity, saveReview, fundingOverview, saveFundingTargets } from "../../packages/services/src/fundraising";
import { bookWorkTime, fundraisingDailyCheck, setAutopilot, weeklySearch } from "../../packages/services/src/fundraising-planning";
import { AppError } from "../../packages/services/src/errors";
import { canManagePlaybooks } from "../../packages/services/src/playbooks";
import { loadSessionUser } from "../../packages/services/src/identity";
import { actingFundraisingUser } from "../../packages/services/src/marketing-team";
import { setTeamPaused, teamBoard } from "../../packages/services/src/team-board";
import { assertTestDatabase, makeUser, resetDatabase } from "../support/db";

const prisma = new PrismaClient();
async function actorFor(email: string, roles: string[]) {
  const user = await makeUser(prisma, email, roles);
  return (await loadSessionUser(prisma, user.id, user.sessionVersion))!;
}
type Actor = Awaited<ReturnType<typeof actorFor>>;
let owner: Actor, other: Actor, finance: Actor, agents: Actor;

beforeAll(() => assertTestDatabase());
beforeEach(async () => {
  await resetDatabase(prisma);
  owner = await actorFor("owner@example.test", ["FUNDRAISING"]);
  other = await actorFor("director@example.test", ["FOUNDER_DIRECTOR"]);
  finance = await actorFor("finance@example.test", ["FINANCE"]);
  agents = await actingFundraisingUser(prisma);
});
afterAll(() => prisma.$disconnect());

const grant = { name: "Example Education Grant", kind: "GRANT" as const, organiser: "Example Foundation", officialLink: "https://example.org/grant", deadline: new Date("2027-03-12T17:00:00.000Z") };
const day = (value: Date) => value.toISOString().slice(0, 10);

async function reviewed() {
  const { id } = await saveOpportunity(prisma, agents, grant, "opportunity-scout");
  await pursue(prisma, owner, id, { ownerId: owner.id, estimatedHours: 24, hoursPerWeek: 8 });
  await saveDraft(prisma, agents, id, "Answer one", "application-writer");
  await saveReview(prisma, agents, id, { version: 1, review: "Strong", verdict: "READY" }, "winning-strategist");
  return id;
}
const pending = async () => (await listApprovals(prisma, "PENDING", owner))[0];

describe("fundraising", () => {
  it("schedules as the curriculum's worked example does", () => {
    const dates = planDates(grant.deadline, 24, 8);
    expect([day(dates.internalDeadline), day(dates.startBy)]).toEqual(["2027-03-05", "2027-02-05"]);
  });

  it("keeps one record per opportunity", async () => {
    const first = await saveOpportunity(prisma, agents, grant);
    const again = await saveOpportunity(prisma, agents, { ...grant, officialLink: "https://example.org/grant?ref=x" });
    expect(again).toMatchObject({ id: first.id, alreadyKnown: true });
  });

  it("writes nothing until a person has chosen to pursue it", async () => {
    const { id } = await saveOpportunity(prisma, agents, grant);
    await expect(saveDraft(prisma, agents, id, "Too early")).rejects.toThrow(/choose to pursue/);
    await saveAnalysis(prisma, agents, id, { breakdown: "Rules", eligibility: "NOT_ELIGIBLE" });
    await expect(pursue(prisma, owner, id, { ownerId: owner.id })).rejects.toThrow(/not eligible/);
  });

  it("lets only the owner approve, only the newest version, then records what was sent", async () => {
    const id = await reviewed();
    await requestFundingApproval(prisma, agents, id, "applications-coordinator");
    await expect(decideApproval(prisma, other, (await pending()).id, { approved: true })).rejects.toThrow(/owner/);
    await expect(markSubmitted(prisma, owner, id, "Ref 1")).rejects.toThrow();
    await decideApproval(prisma, owner, (await pending()).id, { approved: true });
    expect((await getFunding(prisma, id)).status).toBe("APPROVED");

    // A change ends the approval.
    await saveDraft(prisma, agents, id, "Answer two");
    await expect(markSubmitted(prisma, owner, id, "Ref 1")).rejects.toThrow();
    await saveReview(prisma, agents, id, { version: 2, review: "Fine", verdict: "SMALL_CHANGES" });
    await requestFundingApproval(prisma, agents, id);
    await decideApproval(prisma, owner, (await pending()).id, { approved: true });
    await markSubmitted(prisma, owner, id, "Ref 2");
    await recordResult(prisma, owner, id, { won: true });
    expect((await getFunding(prisma, id)).status).toBe("WON");
  });

  it("withdraws a waiting question when the draft changes", async () => {
    const id = await reviewed();
    await requestFundingApproval(prisma, agents, id);
    await saveDraft(prisma, agents, id, "Changed");
    expect(await listApprovals(prisma, "PENDING", owner)).toEqual([]);
  });

  it("moves an application only when the new owner accepts", async () => {
    const id = await reviewed();
    await offerTransfer(prisma, owner, id, other.id);
    expect((await getFunding(prisma, id)).ownerId).toBe(owner.id);
    await expect(answerTransfer(prisma, owner, id, true)).rejects.toThrow();
    await answerTransfer(prisma, other, id, true);
    expect((await getFunding(prisma, id)).ownerId).toBe(other.id);
  });

  it("keeps the agents to their department, with no tool that can submit", () => {
    expect(canUseAgent(owner, "application-writer")).toBe(true);
    expect(canUseAgent(finance, "application-writer")).toBe(false);
    expect(canUseAgent(owner, "content-creator")).toBe(false);
    const tools = toolsFor("applications-coordinator", 2, owner).map((t) => t.name);
    expect(tools).toContain("request_funding_approval");
    expect(tools.filter((t) => /submit|pursue|decide/.test(t))).toEqual([]);
  });

  it("shows a fundraiser only the approvals their role covers, and leaves playbooks to directors", async () => {
    const id = await reviewed();
    await requestFundingApproval(prisma, agents, id);
    const money = { action: "invoice.issue", entityType: "Invoice", entityId: crypto.randomUUID(), summary: "Issue an invoice", payload: {}, requestedBy: other.id };
    const agentMoney = { ...money, action: "agent.action", entityId: crypto.randomUUID(), payload: { permission: "finance.write" } };
    await prisma.$transaction(async (tx) => { await requestApproval(tx, money); await requestApproval(tx, agentMoney); });
    expect((await listApprovals(prisma, "PENDING", owner)).map((r) => r.action)).toEqual(["funding.submit"]);
    expect((await listApprovals(prisma, "PENDING", finance)).map((r) => r.action).sort()).toEqual(["agent.action", "invoice.issue"]);
    expect(await prisma.notification.count({ where: { userId: owner.id, body: "Issue an invoice" } })).toBe(0);
    expect(canManagePlaybooks(await actorFor("both@example.test", ["BUSINESS_DEVELOPMENT", "FUNDRAISING"]))).toBe(false);
    expect(canManagePlaybooks(other)).toBe(true);
  });

  it("adds up awards and requests against the year's target, one currency at a time", async () => {
    const year = new Date().getUTCFullYear();
    await saveFundingTargets(prisma, owner, { year, currency: "KES", amount: "1000000", alreadyRaised: "100000.50", applications: 4 });
    const make = (name: string, data: object) => prisma.fundingOpportunity.create({ data: { name, organiser: name, officialLink: `https://example.org/${name}`, kind: "GRANT", createdById: owner.id, ...data } });
    const before = await fundingOverview(prisma);
    await make("won-kes", { status: "WON", resultAt: new Date(), submittedAt: new Date(), currency: "KES", amountAwarded: "200000.25" });
    await make("won-usd", { status: "WON", resultAt: new Date(), currency: "USD", amountAwarded: "500" });
    await make("asking", { status: "PREPARING", currency: "KES", amountSought: "300000" });
    const after = await fundingOverview(prisma);
    expect(after.raised).toBe(new Prisma.Decimal(before.raised).plus("200000.25").toFixed(2));
    expect(after.raisedElsewhere).toEqual([{ currency: "USD", amount: "500.00" }]);
    expect(after.pipeline).toBe(new Prisma.Decimal(before.pipeline).plus("300000").toFixed(2));
    expect(after.percent).toBe(30);
    expect(after.remaining).toBe(new Prisma.Decimal("1000000").minus(after.raised).toFixed(2));
  });

  it("books work in the owner's free time within the limits, or books nothing", async () => {
    const now = new Date("2027-03-01T05:00:00.000Z"); // Monday 08:00 in Nairobi
    const o = await prisma.fundingOpportunity.create({ data: { name: "Blocks", organiser: "Blocks", officialLink: "https://example.org/blocks", kind: "GRANT", createdById: owner.id, ownerId: owner.id, status: "PURSUING", estimatedHours: 6, doItMyself: "Sign the form", internalDeadline: new Date("2027-03-10T00:00:00.000Z") } });
    // Busy all of Tuesday morning.
    await prisma.calendarEvent.create({ data: { title: "Meeting", startsAt: new Date("2027-03-02T06:00:00.000Z"), endsAt: new Date("2027-03-02T09:00:00.000Z"), createdById: owner.id } });
    const { booked } = await bookWorkTime(prisma, owner, o.id, undefined, now);
    expect(booked.reduce((sum, b) => sum + b.hours, 0)).toBe(7);
    expect(booked.some((b) => b.title.startsWith("DO IT MYSELF:"))).toBe(true);
    const events = await prisma.calendarEvent.findMany({ where: { notes: `funding-work:${o.id}` } });
    expect(events.every((e) => e.createdById === owner.id && !e.shared)).toBe(true);
    expect(events.every((e) => e.startsAt >= new Date("2027-03-02T09:15:00.000Z"))).toBe(true);
    await prisma.fundingOpportunity.update({ where: { id: o.id }, data: { estimatedHours: 200 } });
    await expect(bookWorkTime(prisma, owner, o.id, undefined, now)).rejects.toThrow(/do not fit/);
    expect(await prisma.calendarEvent.count({ where: { notes: `funding-work:${o.id}` } })).toBe(events.length);
  });

  it("reminds once, and searches at most once a week as the person who switched it on", async () => {
    const now = new Date("2027-03-01T05:00:00.000Z");
    await prisma.fundingOpportunity.create({ data: { name: "Soon", organiser: "Soon", officialLink: "https://example.org/soon", kind: "GRANT", createdById: owner.id, ownerId: owner.id, status: "PURSUING", startBy: new Date("2027-03-02T00:00:00.000Z"), deadline: new Date("2027-03-05T00:00:00.000Z") } });
    expect((await fundraisingDailyCheck(prisma, now)).reminders).toBeGreaterThan(0);
    expect((await fundraisingDailyCheck(prisma, now)).reminders).toBe(0);
    const asked: string[] = [];
    const search = (async (_db: unknown, user: { id: string }) => { asked.push(user.id); }) as never;
    expect((await weeklySearch(prisma, now, search)).searched).toBe(false);
    await setAutopilot(prisma, owner, true);
    expect((await weeklySearch(prisma, now, search)).searched).toBe(true);
    expect((await weeklySearch(prisma, now, search)).searched).toBe(false);
    expect(asked).toEqual([owner.id]);
    // Running out of time keeps what was saved and tells the owner. Any other failure is still a failure.
    const failing = (code: string) => (async () => { throw new AppError(code, 504, "Stopped"); }) as never;
    expect((await weeklySearch(prisma, new Date("2027-03-08T05:00:00.000Z"), failing("agent_timeout"))).searched).toBe(true);
    expect(await prisma.notification.count({ where: { userId: owner.id, title: "The weekly search ran out of time" } })).toBe(1);
    await expect(weeklySearch(prisma, new Date("2027-03-15T05:00:00.000Z"), failing("claude_failed"))).rejects.toThrow("Stopped");
    await setAutopilot(prisma, owner, false);
  });

  it("stops a paused team, and counts the board from what is saved", async () => {
    await reviewed();
    const board = await teamBoard(prisma, owner, "fundraising");
    expect(board.stats.inFlight).toBe(1);
    expect(board.agents.find((a) => a.key === "winning-strategist")!.queue).toBe(1);
    await setTeamPaused(prisma, owner, "fundraising", true);
    expect((await teamBoard(prisma, owner, "fundraising")).agents.every((a) => a.status === "paused")).toBe(true);
    await expect(runAgent(prisma, owner, { agentKey: "application-writer", message: "Go" }, async () => ({ output: [] }))).rejects.toThrow(/paused/);
  });
});
