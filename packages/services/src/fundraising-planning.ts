import type { PrismaClient } from "@prisma/client";
import { runAgent } from "./agent-runner";
import { audit, type Db } from "./audit";
import { claudeConfigured } from "./claude";
import { AppError, badRequest, conflict, notFound } from "./errors";
import { documentsChanged, listFundingOwners, nairobiDay } from "./fundraising";
import { loadSessionUser } from "./identity";
import { notify } from "./notifications";
import { hasPermission, type AuthUser } from "./rbac";
import { databaseReady } from "./readiness";
import { teamPaused } from "./team-board";

/**
 * Time for the work, reminders, and the weekly search. Calendar entries are only ever added to the owner's calendar, and
 * only our own are replaced. Nothing here chooses, approves or sends.
 */

const DAY = 86_400_000;
const HOUR = 3_600_000;
const EAT = 3 * HOUR;
const BUFFER = 15 * 60_000;
const LIMITS_KEY = "fundraising.limits";
const AUTOPILOT_KEY = "fundraising.autopilot";
const SEARCHED_KEY = "fundraising.lastSearch";

/** Per person, per day. Hours are Nairobi time, Monday to Friday. */
export type WorkLimits = { applications: number; reviews: number; selfTasks: number; fromHour: number; toHour: number };
export const DEFAULT_LIMITS: WorkLimits = { applications: 2, reviews: 3, selfTasks: 1, fromHour: 9, toHour: 17 };
const HOURS_PER_DAY_EACH = 4;

export async function workLimits(db: Db): Promise<WorkLimits> {
  const row = await db.companySetting.findUnique({ where: { key: LIMITS_KEY } });
  return row ? { ...DEFAULT_LIMITS, ...(JSON.parse(row.value) as Partial<WorkLimits>) } : DEFAULT_LIMITS;
}

export async function saveWorkLimits(db: PrismaClient, actor: AuthUser, input: WorkLimits) {
  if (input.toHour - input.fromHour < 2) throw badRequest("Leave at least two hours between the start and end of the working day");
  const value = JSON.stringify(input);
  await db.$transaction(async (tx) => {
    await tx.companySetting.upsert({ where: { key: LIMITS_KEY }, update: { value }, create: { key: LIMITS_KEY, value } });
    await audit(tx, { actorId: actor.id, action: "funding.limits_update", entity: "CompanySetting", entityId: LIMITS_KEY, meta: input });
  });
}

type Task = { title: string; hours: number; kind: "work" | "review" | "self" };

function tasksFor(name: string, hours: number, selfTask: string | null): Task[] {
  const work = (title: string, length: number): Task => ({ title: `WORK: ${name} - ${title}`, hours: length, kind: "work" });
  const tasks: Task[] = [];
  if (hours >= 4) tasks.push(work("collect documents", 1));
  for (let left = Math.max(1, hours - tasks.length - 1); left > 0; left -= 2) tasks.push(work("draft", Math.min(2, left)));
  tasks.push({ title: `REVIEW: ${name}`, hours: 1, kind: "review" });
  if (selfTask) tasks.push({ title: `DO IT MYSELF: ${name} - ${selfTask.slice(0, 120)}`, hours: 1, kind: "self" });
  return tasks;
}

/** Books blocks of one or two hours in the owner's free time before the internal deadline. All of them fit, or none. */
export async function bookWorkTime(db: PrismaClient, actor: AuthUser, id: string, agent?: string, now = new Date()) {
  return db.$transaction(async (tx) => {
    const o = await tx.fundingOpportunity.findUnique({ where: { id } });
    if (!o) throw notFound("That opportunity does not exist");
    if (!["PURSUING", "PREPARING", "IN_REVIEW", "WAITING_APPROVAL", "APPROVED"].includes(o.status) || !o.ownerId) throw conflict("A person has to choose to pursue this first");
    if (!o.estimatedHours || !o.internalDeadline) throw conflict("Set the deadline and the estimated hours first");
    const limits = await workLimits(tx);
    const mine = `funding-work:${id}`;
    await tx.calendarEvent.deleteMany({ where: { notes: mine, startsAt: { gt: now } } });
    const first = nairobiDay(now).getTime() + DAY;
    const last = o.internalDeadline.getTime();
    // Our deadline markers are reminders, not time taken.
    const events = await tx.calendarEvent.findMany({
      where: { OR: [{ createdById: o.ownerId }, { shared: true }], startsAt: { lt: new Date(last + DAY) }, endsAt: { gt: new Date(first - DAY) } },
      select: { title: true, startsAt: true, endsAt: true, notes: true, createdById: true },
    });
    const busy = events.filter((e) => !e.notes?.startsWith("funding:")).map((e) => ({ title: e.title, from: e.startsAt.getTime(), to: e.endsAt.getTime(), notes: e.notes, own: e.createdById === o.ownerId }));
    const queue = tasksFor(o.name, o.estimatedHours, o.doItMyself);
    const booked: { title: string; startsAt: Date; endsAt: Date }[] = [];
    for (let day = first; day <= last && queue.length; day += DAY) {
      if (new Date(day).getUTCDay() % 6 === 0) continue;
      let hoursToday = 0;
      while (queue.length) {
        const task = queue[0];
        if (hoursToday + task.hours > HOURS_PER_DAY_EACH) break;
        const blocks = busy.filter((b) => b.own && b.notes?.startsWith("funding-work:") && nairobiDay(new Date(b.from)).getTime() === day);
        const applications = new Set([...blocks.map((b) => b.notes), mine]);
        if (applications.size > limits.applications) break;
        if (task.kind === "review" && blocks.filter((b) => b.title.startsWith("REVIEW:")).length >= limits.reviews) break;
        if (task.kind === "self" && blocks.filter((b) => b.title.startsWith("DO IT MYSELF:")).length >= limits.selfTasks) break;
        let slot: number | null = null;
        for (let start = day - EAT + limits.fromHour * HOUR; start + task.hours * HOUR <= day - EAT + limits.toHour * HOUR; start += HOUR / 2) {
          if (!busy.some((b) => start < b.to + BUFFER && start + task.hours * HOUR > b.from - BUFFER)) { slot = start; break; }
        }
        if (slot === null) break;
        const block = { title: task.title, startsAt: new Date(slot), endsAt: new Date(slot + task.hours * HOUR) };
        booked.push(block);
        busy.push({ title: block.title, from: slot, to: block.endsAt.getTime(), notes: mine, own: true });
        hoursToday += task.hours;
        queue.shift();
      }
    }
    if (queue.length) {
      const left = queue.reduce((sum, t) => sum + t.hours, 0);
      throw conflict(`${left} hours do not fit before the internal deadline within the daily limits. Nothing was booked: free some time, change the limits, hand it over or drop it`);
    }
    // Added to the owner's own calendar, so it is theirs to move.
    for (const block of booked) await tx.calendarEvent.create({ data: { ...block, notes: mine, shared: false, createdById: o.ownerId, location: o.officialLink } });
    await audit(tx, { actorId: actor.id, action: "funding.book_time", entity: "FundingOpportunity", entityId: id, meta: { blocks: booked.length, ...(agent ? { agent } : {}) } });
    return { booked: booked.map((b) => ({ title: b.title, startsAt: b.startsAt.toISOString(), hours: (b.endsAt.getTime() - b.startsAt.getTime()) / HOUR })) };
  });
}

/** Said once a week at most, so running the check again changes nothing. */
async function remind(db: PrismaClient, userId: string, title: string, body: string, href: string) {
  const said = await db.notification.count({ where: { userId, title, body, href, createdAt: { gt: new Date(Date.now() - 7 * DAY) } } });
  if (said) return 0;
  await notify(db, { userId, title, body, href });
  return 1;
}

/** Plain date checks, no AI: what must start, what closes soon, what changed and what was put off until today. */
export async function fundraisingDailyCheck(db: PrismaClient, now = new Date()) {
  if (!await databaseReady(db, "fundraising")) return { reminders: 0 };
  const today = nairobiDay(now).getTime();
  const open = await db.fundingOpportunity.findMany({
    where: { status: { in: ["NEW", "PURSUING", "PREPARING", "IN_REVIEW", "WAITING_APPROVAL", "APPROVED"] } },
    include: { drafts: { orderBy: { version: "desc" }, take: 1, select: { documentIds: true, createdAt: true } } },
  });
  const deciders = (await listFundingOwners(db)).map((o) => o.id);
  let sent = 0;
  for (const o of open) {
    const href = `/fundraising/${o.id}`;
    if (o.status === "NEW") {
      if (o.reviewOn && o.reviewOn.getTime() <= today) for (const userId of deciders) sent += await remind(db, userId, "Time to decide", o.name, href);
      continue;
    }
    if (!o.ownerId) continue;
    if (o.status === "PURSUING" && o.startBy && o.startBy.getTime() <= today + 3 * DAY) sent += await remind(db, o.ownerId, "Start this application now", o.name, href);
    if (o.deadline && o.deadline > now && o.deadline.getTime() <= now.getTime() + 7 * DAY) sent += await remind(db, o.ownerId, "An application closes within a week", o.name, href);
    if (o.drafts[0] && await documentsChanged(db, o.drafts[0])) sent += await remind(db, o.ownerId, "A document used in a draft has changed", o.name, href);
  }
  if (nairobiDay(now).getUTCDate() === 1) for (const userId of deciders) sent += await remind(db, userId, "Monthly fundraising review", "See the last 30 days and what to change.", "/fundraising");
  return { reminders: sent };
}

export async function autopilotOwner(db: Db) {
  return (await db.companySetting.findUnique({ where: { key: AUTOPILOT_KEY } }))?.value || null;
}

/** On means the Scout searches each week as the person who switched it on. It still cannot pursue or send. */
export async function setAutopilot(db: PrismaClient, actor: AuthUser, on: boolean) {
  if (on && !hasPermission(actor, "agents.use")) throw conflict("Your role cannot use agents");
  const value = on ? actor.id : "";
  await db.$transaction(async (tx) => {
    await tx.companySetting.upsert({ where: { key: AUTOPILOT_KEY }, update: { value }, create: { key: AUTOPILOT_KEY, value } });
    await audit(tx, { actorId: actor.id, action: on ? "funding.autopilot_on" : "funding.autopilot_off", entity: "CompanySetting", entityId: AUTOPILOT_KEY });
  });
}

/** Once in each week that starts on Monday. A missed Monday is caught up the next day. */
export async function weeklySearch(db: PrismaClient, now = new Date(), search: typeof runAgent = runAgent) {
  if (!await databaseReady(db, "fundraising")) return { searched: false, why: "Waiting for the database update" };
  const ownerId = await autopilotOwner(db);
  if (!ownerId || await teamPaused(db, "fundraising")) return { searched: false, why: "Autopilot is off or the team is paused" };
  if (!claudeConfigured() && search === runAgent) return { searched: false, why: "The Anthropic key is not set" };
  const today = nairobiDay(now);
  const week = new Date(today.getTime() - ((today.getUTCDay() + 6) % 7) * DAY).toISOString().slice(0, 10);
  const record = await db.user.findUnique({ where: { id: ownerId }, select: { sessionVersion: true } });
  const user = record && await loadSessionUser(db, ownerId, record.sessionVersion);
  if (!user || !hasPermission(user, "fundraising.write") || !hasPermission(user, "agents.use")) return { searched: false, why: "The person who switched Autopilot on can no longer run it" };
  // Claimed before the run, so it happens at most once a week.
  await db.companySetting.upsert({ where: { key: SEARCHED_KEY }, update: {}, create: { key: SEARCHED_KEY, value: "" } });
  const claimed = await db.companySetting.updateMany({ where: { key: SEARCHED_KEY, value: { not: week } }, data: { value: week } });
  if (!claimed.count) return { searched: false, why: "Already searched this week" };
  let finished = true;
  await search(db, user, { agentKey: "opportunity-scout", source: "WORKFLOW", message: "Run this week's search. Read what we already track first, bring at most five new opportunities that fit, best first, and save each one as soon as it is checked. Do not start any application." }).catch((error: unknown) => {
    // Nobody is there to write "continue", and what was saved before time ran out is kept.
    if (!(error instanceof AppError && error.code === "agent_timeout")) throw error;
    finished = false;
  });
  await notify(db, { userId: ownerId, title: finished ? "The weekly search has run" : "The weekly search ran out of time", body: finished ? "New finds are waiting for your decision." : "Anything it saved is waiting for your decision. Ask the Scout to search again for more.", href: "/fundraising/opportunities" });
  return { searched: true };
}
