import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { runAgent } from "../../packages/services/src/agent-runner";
import { loadSessionUser } from "../../packages/services/src/identity";
import type { ModelRequest, ResponsesClient } from "../../packages/services/src/openai";
import { setPreferences } from "../../packages/services/src/preferences";
import { businessPulse, listSekaniMessages, markSekaniMessagesRead, MESSAGE_NOTICE, nudgePerson, saveMonitorSettings, DEFAULT_MONITOR } from "../../packages/services/src/sekani-monitor";
import { runDueSekaniCheck } from "../../packages/services/src/sekani-schedule";
import { applyRetention, updateRetentionPolicy } from "../../packages/services/src/settings";
import { assertTestDatabase, makeUser, resetDatabase } from "../support/db";

const prisma = new PrismaClient();
async function actorFor(email: string, roles: string[], name: string) {
  const user = await makeUser(prisma, email, roles);
  await prisma.user.update({ where: { id: user.id }, data: { name } });
  return (await loadSessionUser(prisma, user.id, user.sessionVersion))!;
}
type Actor = Awaited<ReturnType<typeof actorFor>>;
let director: Actor, admin: Actor, amina: Actor, brian: Actor, seller: Actor;

// Tuesday 5 January 2027. Nairobi is three hours ahead of UTC.
const at = (nairobi: string, day = "2027-01-05") => new Date(`${day}T${nairobi}:00+03:00`);
const MORNING = at("08:01");
const task = (assigneeId: string, title: string, due: string) => prisma.task.create({ data: { title, assigneeId, dueDate: new Date(`${due}T00:00:00Z`) } });
const bell = (userId: string) => prisma.notification.findMany({ where: { userId, title: MESSAGE_NOTICE.title } });

beforeAll(() => assertTestDatabase());
afterAll(() => prisma.$disconnect());
beforeEach(async () => {
  await resetDatabase(prisma);
  director = await actorFor("director@example.test", ["FOUNDER_DIRECTOR"], "Wanjiku Director");
  admin = await actorFor("admin@example.test", ["SUPER_ADMIN"], "Otieno Admin");
  amina = await actorFor("amina@example.test", ["TEAM_MEMBER"], "Amina Yusuf");
  brian = await actorFor("brian@example.test", ["TEAM_MEMBER"], "Brian Kip");
  seller = await actorFor("seller@example.test", ["BUSINESS_DEVELOPMENT"], "Zuri Seller");
});

describe("scheduled checks", () => {
  it("messages only people with work due, once, however many times and callers run it", async () => {
    await task(amina.id, "Send the proposal", "2027-01-02");
    await task(brian.id, "Next month's plan", "2027-02-01");
    const results = await Promise.all([runDueSekaniCheck(prisma, MORNING), runDueSekaniCheck(prisma, MORNING)]);
    await runDueSekaniCheck(prisma, at("08:30"));
    expect(results.filter((result) => result.ran)).toHaveLength(1);
    const [message, ...rest] = await listSekaniMessages(prisma, amina.id);
    expect(rest).toEqual([]);
    expect(message.body).toContain('"Send the proposal", 3 days late');
    expect(await listSekaniMessages(prisma, brian.id)).toEqual([]);
    // The bell and its email never say what the message is about.
    expect(await bell(amina.id)).toEqual([expect.objectContaining({ body: MESSAGE_NOTICE.body, href: "/ai" })]);
  });

  it("uses sir and miss only for people who chose it, and first names otherwise", async () => {
    await setPreferences(prisma, brian.id, { addressAs: "SIR" });
    await setPreferences(prisma, amina.id, { addressAs: "MISS" });
    for (const person of [amina, brian, seller]) await task(person.id, "Report", "2027-01-05");
    await runDueSekaniCheck(prisma, MORNING);
    const opening = async (id: string) => (await listSekaniMessages(prisma, id))[0].body.split(".")[0];
    expect(await opening(brian.id)).toBe("Good morning, sir");
    expect(await opening(amina.id)).toBe("Good morning, miss");
    expect(await opening(seller.id)).toBe("Good morning, Zuri");
  });

  it("gives directors a team summary, and nobody else sees another person's lateness", async () => {
    await task(amina.id, "Secret client work", "2027-01-01");
    await task(seller.id, "Call back", "2027-01-05");
    await runDueSekaniCheck(prisma, at("17:05"));
    const summary = (await listSekaniMessages(prisma, director.id))[0].body;
    expect(summary).toContain("Amina Yusuf, 1 overdue, the oldest by 4 days");
    expect(summary).not.toContain("Secret client work");
    expect((await listSekaniMessages(prisma, seller.id))[0].body).not.toContain("Amina");
  });

  it("runs nothing at weekends, too late in the day's slot, or when switched off", async () => {
    await task(amina.id, "Late", "2027-01-01");
    expect(await runDueSekaniCheck(prisma, at("08:01", "2027-01-09"))).toEqual({ ran: false });
    expect(await runDueSekaniCheck(prisma, at("23:00"))).toEqual({ ran: false });
    await saveMonitorSettings(prisma, director, { ...DEFAULT_MONITOR, enabled: false });
    expect(await runDueSekaniCheck(prisma, MORNING)).toEqual({ ran: false });
    expect(await prisma.sekaniMessage.count()).toBe(0);
    await expect(saveMonitorSettings(prisma, director, { ...DEFAULT_MONITOR, endOfDay: "07:00" })).rejects.toMatchObject({ status: 400 });
  });
});

describe("calling someone out", () => {
  it("sends one private message a day, from the records, and says who asked", async () => {
    await task(amina.id, "Send the proposal", "2027-01-02");
    const sent = await Promise.allSettled([nudgePerson(prisma, director, amina.id, MORNING), nudgePerson(prisma, admin, amina.id, MORNING)]);
    expect(sent.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const messages = await listSekaniMessages(prisma, amina.id);
    expect(messages).toHaveLength(1);
    expect(messages[0].body).toMatch(/(Wanjiku Director|Otieno Admin) asked me to raise this with you/);
    expect(await prisma.auditLog.count({ where: { action: "sekani.nudge", entityId: amina.id } })).toBe(1);
  });

  it("refuses when there is nothing true to raise, and refuses people who do not run the business", async () => {
    await expect(nudgePerson(prisma, director, brian.id, MORNING)).rejects.toMatchObject({ status: 409 });
    await task(amina.id, "Late", "2027-01-01");
    await expect(nudgePerson(prisma, seller, amina.id, MORNING)).rejects.toMatchObject({ status: 403 });
    await expect(nudgePerson(prisma, director, director.id, MORNING)).rejects.toMatchObject({ status: 400 });
    expect(await prisma.sekaniMessage.count()).toBe(0);
  });
});

describe("messages", () => {
  it("can be marked read only by their owner, which also answers the bell", async () => {
    await task(amina.id, "Late", "2027-01-01");
    await nudgePerson(prisma, director, amina.id, MORNING);
    const [message] = await listSekaniMessages(prisma, amina.id);
    await markSekaniMessagesRead(prisma, brian.id, [message.id]);
    expect((await listSekaniMessages(prisma, amina.id))[0].readAt).toBeNull();
    await markSekaniMessagesRead(prisma, amina.id, [message.id]);
    expect((await listSekaniMessages(prisma, amina.id))[0].readAt).not.toBeNull();
    expect((await bell(amina.id))[0].readAt).not.toBeNull();
  });

  it("are removed with old read notifications", async () => {
    await task(amina.id, "Late", "2027-01-01");
    await nudgePerson(prisma, director, amina.id, MORNING);
    await markSekaniMessagesRead(prisma, amina.id, (await listSekaniMessages(prisma, amina.id)).map((m) => m.id), MORNING);
    await updateRetentionPolicy(prisma, admin, { readNotificationsDays: 7 });
    await applyRetention(prisma, new Date(MORNING.getTime() + 8 * 86_400_000));
    expect(await prisma.sekaniMessage.count()).toBe(0);
  });
});

describe("the pulse", () => {
  it("shows directors the team and areas, and everyone else only what their role opens", async () => {
    await task(amina.id, "Late", "2027-01-01");
    const full = await businessPulse(prisma, director, MORNING);
    expect(full.people?.[0]).toMatchObject({ name: "Amina Yusuf", overdue: 1, oldestDays: 4 });
    expect(full.areas.find((area) => area.key === "team")).toMatchObject({ status: "watch", detail: "1 person has overdue tasks" });
    // With no books there is nothing to judge, and that is never called good.
    expect(full.areas.find((area) => area.key === "finance")).toMatchObject({ status: "unknown" });
    expect(full.briefing).toMatch(/^Good morning, Wanjiku\. .*Amina Yusuf, 1 overdue/);
    expect(full.monitor).toMatchObject({ next: { label: "Tasks almost due", day: "2027-01-05", time: "13:00" }, canManage: true });

    const limited = await businessPulse(prisma, seller, MORNING);
    expect(limited.people).toBeNull();
    expect(limited.areas.map((area) => area.key)).toEqual(["sales", "partnerships", "tasks"]);
    expect(JSON.stringify(limited)).not.toContain("Amina");
  });
});

describe("the assistant", () => {
  it("is told how to address the person and to lead honestly, and only directors get the nudge tool", async () => {
    const requests: ModelRequest[] = [];
    const client: ResponsesClient = async (request) => { requests.push(request); return { output: [{ type: "message", content: [{ type: "output_text", text: "Understood." }] }] }; };
    await setPreferences(prisma, director.id, { addressAs: "MISS" });
    const agents = await import("../../packages/services/src/agent-registry");
    await agents.seedAgents(prisma);
    for (const user of [director, seller]) await runAgent(prisma, user, { agentKey: "guide", message: "Who is behind?" }, client, { embedder: null });
    expect(requests[0].instructions).toContain('Address this person as "miss"');
    expect(requests[0].instructions).toContain("Never suggest anything unlawful");
    expect(requests[1].instructions).toContain("Never guess anyone's gender");
    const tools = (index: number) => requests[index].tools.map((item) => item.name);
    expect(tools(0)).toEqual(expect.arrayContaining(["business_pulse", "nudge_teammate"]));
    expect(tools(1)).toContain("business_pulse");
    expect(tools(1)).not.toContain("nudge_teammate");
  });
});
