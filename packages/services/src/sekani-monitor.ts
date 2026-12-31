import { Prisma, type AddressAs, type PrismaClient, type SekaniMessageKind } from "@prisma/client";
import { agentControls, closeInterruptedRuns } from "./ai-spend";
import { securityOverview } from "./security-watch";
import { approvalsVisibleTo } from "./approvals";
import { audit, type Db } from "./audit";
import { executiveDashboard } from "./dashboard";
import { badRequest, conflict, forbidden, notFound } from "./errors";
import { formatMoney } from "./money";
import { notify } from "./notifications";
import { hasPermission, type AuthUser } from "./rbac";
import { databaseReady, requireDatabase } from "./readiness";
import { addressWord, greeting, hail, nairobiIsoDay, nairobiTime, plural, savedAddress, savedAddresses } from "./sekani-voice";
import { isServiceAccount } from "./service-accounts";

/**
 * Sekani watching the business. Every statement here is counted from saved records and follows a rule written below, with
 * no model involved, so Sekani never says someone is behind when the records do not. People are judged only on their own
 * tasks: HR records are never read. Each area is included only if the person asking can open that module.
 */

const DAY = 86_400_000;
const SETTINGS_KEY = "sekani.monitor";
export const MESSAGE_NOTICE = { title: "Sekani has a message for you", body: "Open the Sekani page to hear it.", href: "/ai" } as const;

// ---- When the checks run ------------------------------------------------------------------------------------------

export type CheckSlot = Exclude<SekaniMessageKind, "NUDGE">;
export type MonitorSettings = { enabled: boolean; startOfDay: string; dueSoon: string; endOfDay: string };
/** Nairobi time, Monday to Friday. The Vercel schedule in vercel.json calls at these times. */
export const DEFAULT_MONITOR: MonitorSettings = { enabled: true, startOfDay: "08:00", dueSoon: "13:00", endOfDay: "17:00" };
export const SLOT_LABEL: Record<CheckSlot, string> = { START_OF_DAY: "Start of day", DUE_SOON: "Tasks almost due", END_OF_DAY: "End of day" };
/** A check missed by more than this is skipped: a morning message is no use in the evening. */
const LATE_MINUTES = 180;

export async function monitorSettings(db: Db): Promise<MonitorSettings> {
  const row = await db.companySetting.findUnique({ where: { key: SETTINGS_KEY } });
  return row ? { ...DEFAULT_MONITOR, ...(JSON.parse(row.value) as Partial<MonitorSettings>) } : DEFAULT_MONITOR;
}

export async function saveMonitorSettings(db: PrismaClient, actor: AuthUser, input: MonitorSettings) {
  if (!(input.startOfDay < input.dueSoon && input.dueSoon < input.endOfDay)) throw badRequest("Put the three checks in order: start of day, tasks almost due, end of day");
  const value = JSON.stringify(input);
  await db.$transaction(async (tx) => {
    await tx.companySetting.upsert({ where: { key: SETTINGS_KEY }, update: { value }, create: { key: SETTINGS_KEY, value } });
    await audit(tx, { actorId: actor.id, action: "sekani.monitor_update", entity: "CompanySetting", entityId: SETTINGS_KEY, meta: input });
  });
  return input;
}

const slotTimes = (settings: MonitorSettings): [CheckSlot, string][] => [["START_OF_DAY", settings.startOfDay], ["DUE_SOON", settings.dueSoon], ["END_OF_DAY", settings.endOfDay]];
const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const isWeekend = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay() % 6 === 0;

/** The check that should have run by now, if it is not too late for it. */
export function dueSlot(settings: MonitorSettings, now: Date): { slot: CheckSlot; day: string } | null {
  const day = nairobiIsoDay(now);
  if (!settings.enabled || isWeekend(day)) return null;
  const time = minutes(nairobiTime(now));
  const last = slotTimes(settings).filter(([, at]) => minutes(at) <= time).at(-1);
  return last && time - minutes(last[1]) <= LATE_MINUTES ? { slot: last[0], day } : null;
}

export function nextCheck(settings: MonitorSettings, now: Date): { label: string; day: string; time: string } | null {
  if (!settings.enabled) return null;
  const time = nairobiTime(now);
  for (let ahead = 0; ahead < 7; ahead++) {
    const day = nairobiIsoDay(new Date(now.getTime() + ahead * DAY));
    if (isWeekend(day)) continue;
    const next = slotTimes(settings).find(([, at]) => ahead > 0 || at > time);
    if (next) return { label: SLOT_LABEL[next[0]], day, time: next[1] };
  }
  return null;
}

// ---- Tasks and people ---------------------------------------------------------------------------------------------

type OpenTask = { title: string; dueDate: Date | null; assigneeId: string | null; project: { name: string } | null };
/** Task due dates are stored as midnight UTC on the day, so their day is the UTC date. */
const dueDay = (task: OpenTask) => task.dueDate!.toISOString().slice(0, 10);
const daysLate = (task: OpenTask, day: string) => Math.round((Date.parse(day) - Date.parse(dueDay(task))) / DAY);

const openTasks = (db: Db, day: string, assigneeId?: string): Promise<OpenTask[]> => db.task.findMany({
  where: { status: { not: "DONE" }, assigneeId: assigneeId ?? { not: null }, dueDate: { not: null, lte: new Date(`${day}T23:59:59.999Z`) } },
  orderBy: { dueDate: "asc" }, select: { title: true, dueDate: true, assigneeId: true, project: { select: { name: true } } },
});

function split(tasks: OpenTask[], day: string) {
  const overdue = tasks.filter((task) => dueDay(task) < day);
  return { overdue, today: tasks.filter((task) => dueDay(task) === day), oldestDays: overdue.length ? daysLate(overdue[0], day) : 0 };
}

const activePeople = async (db: Db) => {
  const addresses = await savedAddresses(db);
  return (await db.user.findMany({
  where: { status: "ACTIVE" }, orderBy: { email: "asc" },
  select: { id: true, name: true, email: true, roles: { select: { role: { select: { name: true, permissions: { select: { permission: { select: { key: true } } } } } } } } },
})).filter((user) => !isServiceAccount(user.email)).map(({ roles, ...user }) => ({
  ...user, addressAs: addresses.get(user.id) ?? null, display: user.name ?? user.email,
  auth: { id: user.id, roles: roles.map(({ role }) => ({ name: role.name, permissions: role.permissions.map((p) => p.permission.key) })) } satisfies AuthUser,
}));
};

export type PersonLoad = { id: string; name: string; overdue: number; oldestDays: number; dueToday: number; doneThisWeek: number; messagedToday: boolean };

/** Counts only, never titles, because someone who sees the team may not see every project. Furthest behind first. */
async function teamLoad(db: PrismaClient, now: Date): Promise<PersonLoad[]> {
  const day = nairobiIsoDay(now);
  const [people, tasks, done, nudges] = await Promise.all([
    activePeople(db), openTasks(db, day),
    db.task.groupBy({ by: ["assigneeId"], where: { status: "DONE", completedAt: { gte: new Date(now.getTime() - 7 * DAY) }, assigneeId: { not: null } }, _count: { _all: true } }),
    databaseReady(db, "sekani").then((ready) => (ready ? db.sekaniMessage.findMany({ where: { kind: "NUDGE", dedupeKey: { endsWith: `:${day}` } }, select: { userId: true } }) : [])),
  ]);
  return people.map(({ id, display }) => {
    const own = split(tasks.filter((task) => task.assigneeId === id), day);
    return {
      id, name: display, overdue: own.overdue.length, oldestDays: own.oldestDays, dueToday: own.today.length,
      doneThisWeek: done.find((row) => row.assigneeId === id)?._count._all ?? 0, messagedToday: nudges.some((nudge) => nudge.userId === id),
    };
  }).sort((a, b) => b.overdue - a.overdue || b.oldestDays - a.oldestDays || b.dueToday - a.dueToday);
}

// ---- The state of the business -------------------------------------------------------------------------------------

/** "unknown" means there is nothing recorded to judge by, which is never reported as good. */
export type AreaStatus = "on-track" | "watch" | "behind" | "unknown";
export type Area = { key: string; label: string; status: AreaStatus; detail: string; href: string };

const list = (parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(", ");
const judge = (behind: boolean, watch: boolean): AreaStatus => (behind ? "behind" : watch ? "watch" : "on-track");

async function readAreas(db: PrismaClient, user: AuthUser, team: PersonLoad[] | null, now: Date): Promise<Area[]> {
  const can = (permission: string) => hasPermission(user, permission);
  const today = new Date(`${nairobiIsoDay(now)}T00:00:00.000Z`);
  const [board, lateDeals, lateContent, mine, approvals, oldApprovals, failedRuns, pausedTeams, controls, security, deadJobs] = await Promise.all([
    executiveDashboard(db, user, { period: "month", now }),
    can("sales.read") ? db.opportunity.count({ where: { stage: { notIn: ["WON", "LOST"] }, expectedCloseDate: { lt: today } } }) : 0,
    can("marketing.read") ? db.contentItem.count({ where: { status: { in: ["IDEA", "DRAFT"] }, publishDate: { lt: today } } }) : 0,
    can("tasks.read") ? openTasks(db, nairobiIsoDay(now), user.id) : null,
    can("approvals.decide") ? db.approvalRequest.count({ where: { status: "PENDING", requestedBy: { not: user.id }, ...approvalsVisibleTo(user) } }) : null,
    can("approvals.decide") ? db.approvalRequest.count({ where: { status: "PENDING", requestedBy: { not: user.id }, createdAt: { lt: new Date(now.getTime() - 2 * DAY) }, ...approvalsVisibleTo(user) } }) : 0,
    can("agents.manage") ? db.agentRun.count({ where: { status: "FAILED", parentRunId: null, startedAt: { gte: new Date(now.getTime() - DAY) } } }) : null,
    can("agents.manage") ? db.companySetting.count({ where: { key: { startsWith: "agents.paused.", not: "agents.paused.all" }, value: "true" } }) : 0,
    can("agents.manage") ? agentControls(db) : null,
    can("audit.read") ? securityOverview(db, now) : null,
    can("workflows.manage") ? db.workflowRun.count({ where: { status: "DEAD" } }) : null,
  ]);
  const areas: Area[] = [];
  const add = (key: string, label: string, href: string, status: AreaStatus, detail: string, good: string) => areas.push({ key, label, href, status, detail: detail || good });

  if (board.finance) {
    const { receivables, hasPostedJournals, netProfit } = board.finance;
    const late = receivables.buckets.slice(1).reduce((sum, bucket) => sum + bucket.count, 0);
    const veryLate = receivables.buckets.slice(2).reduce((sum, bucket) => sum + bucket.count, 0);
    const loss = netProfit.startsWith("-");
    if (!hasPostedJournals) add("finance", "Finance", "/finance", "unknown", "No posted journals yet, so I cannot judge it", "");
    else add("finance", "Finance", "/finance", judge(veryLate > 0, late > 0 || loss), list([
      late > 0 && `${plural(late, "invoice")} overdue, ${formatMoney(receivables.overdueTotal, "KES")} to collect`, veryLate > 0 && `${veryLate} by more than 30 days`, loss && "spending is above revenue this month",
    ]), "Nothing is overdue from clients");
  }
  if (board.sales) add("sales", "Sales", "/sales", judge(lateDeals >= 3, lateDeals > 0), lateDeals > 0 ? `${plural(lateDeals, "open deal")} past the expected close date` : "", "No open deal is past its close date");
  if (board.projects) {
    const { overdueTasks, overdueMilestones, unassigned } = board.projects;
    add("projects", "Projects", "/projects", judge(overdueMilestones > 0 || overdueTasks >= 5, overdueTasks > 0 || unassigned > 0), list([
      overdueMilestones > 0 && `${plural(overdueMilestones, "milestone")} missed`, overdueTasks > 0 && `${plural(overdueTasks, "task")} overdue`, unassigned > 0 && `${plural(unassigned, "task")} with no owner`,
    ]), "Every milestone and task is on time");
  }
  if (can("marketing.read")) add("marketing", "Marketing", "/marketing", judge(lateContent >= 3, lateContent > 0), lateContent > 0 ? `${plural(lateContent, "post")} past the publish date and still not ready` : "", "No post is past its publish date");
  if (board.attention.partnerFollowUps !== null) {
    const late = board.attention.partnerFollowUps;
    add("partnerships", "Partnerships", "/partnerships", judge(late >= 3, late > 0), late > 0 ? `${plural(late, "follow-up")} overdue` : "", "Every partner follow-up is on time");
  }
  if (team) {
    const late = team.filter((person) => person.overdue > 0).length;
    add("team", "Team", "/activity", judge(team.some((person) => person.overdue >= 3 || person.oldestDays >= 7), late > 0), late > 0 ? `${plural(late, "person has", "people have")} overdue tasks` : "", "Nobody has an overdue task");
  }
  if (mine) {
    const own = split(mine, nairobiIsoDay(now));
    add("tasks", "Your tasks", "/tasks", judge(own.overdue.length >= 3 || own.oldestDays >= 7, mine.length > 0), list([own.overdue.length > 0 && `${own.overdue.length} overdue`, own.today.length > 0 && `${own.today.length} due today`]), "Nothing of yours is due");
  }
  if (approvals !== null) add("approvals", "Approvals", "/approvals", judge(oldApprovals > 0, approvals > 0), list([approvals > 0 && `${approvals} waiting for you`, oldApprovals > 0 && `${oldApprovals} for more than two days`]), "Nothing is waiting for your decision");
  if (failedRuns !== null) add("agents", "Agents", "/ai/runs", judge(failedRuns >= 3 || !!controls?.reached, failedRuns > 0 || pausedTeams > 0 || !!controls?.paused), list([controls?.paused && "every agent is paused", controls?.reached && `today's limit of USD ${controls.dailyCapUsd} is reached`,
      failedRuns > 0 && `${plural(failedRuns, "run")} failed in the last day`, pausedTeams > 0 && `${plural(pausedTeams, "team")} paused`]), "No agent run failed in the last day");
  if (security) add("security", "Security", "/admin/audit", judge(security.blocks.length > 0, security.reportedToday > 0), list([
    security.reportedToday > 0 && `${plural(security.reportedToday, "attack")} noticed in the last day`, security.blocks.length > 0 && `${plural(security.blocks.length, "address", "addresses")} blocked now`,
  ]), "No attack noticed in the last day");
  if (deadJobs !== null) add("workflows", "Automation", "/admin/workflows", judge(deadJobs > 0, false), deadJobs > 0 ? `${plural(deadJobs, "job")} failed and need a retry` : "", "No failed background jobs");
  return areas;
}

const RANK: Record<AreaStatus, number> = { behind: 0, watch: 1, unknown: 2, "on-track": 3 };

/** What Sekani says aloud when asked for a briefing. Short, in order of urgency, and only from the figures above. */
export function briefingText(opening: string, areas: Area[], team: PersonLoad[] | null) {
  const judged = areas.filter((area) => area.status !== "unknown");
  const ranked = judged.filter((area) => area.status !== "on-track").sort((a, b) => RANK[a.status] - RANK[b.status]);
  const lines = [opening];
  if (judged.length === 0) return `${opening} There is nothing recorded yet for me to judge.`;
  lines.push(ranked.length === 0 ? `All ${judged.length} areas you can see are on track. Hold that standard.` : `${judged.length - ranked.length} of ${judged.length} areas are on track.`);
  for (const area of ranked.slice(0, 3)) lines.push(`${area.label} ${area.status === "behind" ? "is behind" : "needs watching"}: ${area.detail}.`);
  const late = (team ?? []).filter((person) => person.overdue > 0).slice(0, 3);
  if (late.length) lines.push(`Behind on their own work: ${late.map((person) => `${person.name}, ${person.overdue} overdue, the oldest by ${plural(person.oldestDays, "day")}`).join("; ")}.`);
  if (ranked[0]) lines.push(`Start with ${ranked[0].label.toLowerCase()}.${ranked[0].status === "behind" ? " Clear that before anything new." : ""}`);
  return lines.join(" ");
}

export async function businessPulse(db: PrismaClient, user: AuthUser, now = new Date()) {
  await closeInterruptedRuns(db, now);
  const team = hasPermission(user, "dashboard.read") ? await teamLoad(db, now) : null;
  const [profile, addressAs, ready, areas, settings, last] = await Promise.all([
    db.user.findUniqueOrThrow({ where: { id: user.id }, select: { name: true } }),
    savedAddress(db, user.id),
    databaseReady(db, "sekani"),
    readAreas(db, user, team, now),
    monitorSettings(db),
    db.workflowRun.findFirst({ where: { type: "sekani_check", status: "SUCCEEDED" }, orderBy: { finishedAt: "desc" }, select: { finishedAt: true } }),
  ]);
  const judged = areas.filter((area) => area.status !== "unknown");
  return {
    at: now, addressAs,
    /** False until the database can hold messages. Everything else here is counted from records that already exist. */
    ready,
    areas, onTrack: judged.filter((area) => area.status === "on-track").length, judged: judged.length,
    people: team, briefing: briefingText(hail(greeting(now), addressWord({ name: profile.name, addressAs })), areas, team),
    monitor: { ...settings, next: nextCheck(settings, now), lastRunAt: last?.finishedAt ?? null, canManage: hasPermission(user, "agents.manage") },
  };
}

// ---- Messages ------------------------------------------------------------------------------------------------------

/** Always the caller's own. There is no way to read what Sekani said to someone else. */
export async function listSekaniMessages(db: PrismaClient, userId: string) {
  if (!await databaseReady(db, "sekani")) return [];
  return db.sekaniMessage.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 20, select: { id: true, kind: true, title: true, body: true, readAt: true, createdAt: true } });
}

export async function markSekaniMessagesRead(db: PrismaClient, userId: string, ids: string[], now = new Date()) {
  await requireDatabase(db, "sekani");
  await db.$transaction(async (tx) => {
    await tx.sekaniMessage.updateMany({ where: { userId, id: { in: ids }, readAt: null }, data: { readAt: now } });
    // The bell only said to come here, so it is answered once nothing is left to hear.
    if (await tx.sekaniMessage.count({ where: { userId, readAt: null } }) === 0) {
      await tx.notification.updateMany({ where: { userId, readAt: null, title: MESSAGE_NOTICE.title, href: MESSAGE_NOTICE.href }, data: { readAt: now } });
    }
  });
}

async function deliver(tx: Prisma.TransactionClient, message: { userId: string; kind: SekaniMessageKind; title: string; body: string; dedupeKey: string; sentById?: string }) {
  await tx.sekaniMessage.create({ data: message });
  // The bell and any email say only that there is a message: what it says is for that person, on the page.
  await notify(tx, { userId: message.userId, ...MESSAGE_NOTICE });
}

const quote = (task: OpenTask) => `"${task.title}"${task.project ? ` on ${task.project.name}` : ""}`;

/** What someone's own records say about their day, or null when there is nothing worth interrupting them for. */
export function checkMessage(slot: CheckSlot, person: { name: string | null; addressAs: AddressAs | null }, tasks: OpenTask[], day: string): string | null {
  const { overdue, today, oldestDays } = split(tasks, day);
  const address = addressWord(person);
  const firm = overdue.length >= 3 || oldestDays >= 3;
  const late = overdue.length > 0 && `${plural(overdue.length, "task is", "tasks are")} overdue. The oldest is ${quote(overdue[0])}, ${plural(oldestDays, "day")} late.`;
  if (slot === "START_OF_DAY") {
    if (!overdue.length && !today.length) return null;
    return [hail("Good morning", address), late, today.length > 0 && `${plural(today.length, "task is", "tasks are")} due today, starting with ${quote(today[0])}.`,
      firm ? "Late work slows down everyone waiting on it. Clear the oldest one first, or agree a new date with your lead this morning." : "Set the order now and finish the first one before you open anything new."].filter(Boolean).join(" ");
  }
  if (slot === "DUE_SOON") {
    if (!today.length) return null;
    return [hail("A quick check", address), `${quote(today[0])} is due today and still open${today.length > 1 ? `, with ${today.length - 1} more behind it` : ""}.`, "If it will be done by the end of the day, carry on. If not, tell your lead now, while there is time to help."].join(" ");
  }
  if (!overdue.length && !today.length) return null;
  return [hail("The day is closing", address), today.length > 0 && `${plural(today.length, "task", "tasks")} due today ${today.length === 1 ? "is" : "are"} still open: ${quote(today[0])}${today.length > 1 ? ` and ${today.length - 1} more` : ""}.`, late,
    firm ? "This has slipped too far. Before you leave, finish it, hand it over, or put a new date on it that you will keep." : "Before you leave, mark what is finished and put a new date on what is not."].filter(Boolean).join(" ");
}

function teamSummary(slot: CheckSlot, team: PersonLoad[], viewerId: string) {
  const others = team.filter((person) => person.id !== viewerId && person.overdue > 0);
  if (!others.length) return "Nobody else on the team has an overdue task.";
  const named = others.slice(0, 3).map((person) => `${person.name}, ${person.overdue} overdue, the oldest by ${plural(person.oldestDays, "day")}`).join("; ");
  return `On the team, ${plural(others.length, "person is", "people are")} behind: ${named}. ${slot === "START_OF_DAY" ? "Speak to them today and find out what is in the way." : "Agree with each of them what gets finished first tomorrow."}`;
}

/** One scheduled check, for everyone, in the workflow's transaction. Its unique key stops a repeat from sending twice. */
export async function sendCheckMessages(tx: Prisma.TransactionClient, payload: { slot: CheckSlot; day: string }, now: Date) {
  const { slot, day } = payload;
  if (day !== nairobiIsoDay(now)) return { skipped: "Too late for this check" };
  if (!(await monitorSettings(tx)).enabled) return { skipped: "The checks are switched off" };
  const [people, tasks] = await Promise.all([activePeople(tx), openTasks(tx, day)]);
  const team: PersonLoad[] = people.map(({ id, display }) => {
    const own = split(tasks.filter((task) => task.assigneeId === id), day);
    return { id, name: display, overdue: own.overdue.length, oldestDays: own.oldestDays, dueToday: own.today.length, doneThisWeek: 0, messagedToday: false };
  }).sort((a, b) => b.overdue - a.overdue || b.oldestDays - a.oldestDays);
  let sent = 0;
  for (const person of people) {
    const own = hasPermission(person.auth, "tasks.read") ? checkMessage(slot, person, tasks.filter((task) => task.assigneeId === person.id), day) : null;
    const leads = slot !== "DUE_SOON" && hasPermission(person.auth, "dashboard.read") && team.some((other) => other.id !== person.id && other.overdue > 0);
    if (!own && !leads) continue;
    const opening = own ?? `${hail(slot === "START_OF_DAY" ? "Good morning" : "The day is closing", addressWord(person))} Your own work is on time.`;
    const body = leads ? `${opening} ${teamSummary(slot, team, person.id)}` : opening;
    await deliver(tx, { userId: person.id, kind: slot, title: SLOT_LABEL[slot], body, dedupeKey: `${slot}:${person.id}:${day}` });
    sent++;
  }
  return { sent };
}

/** The sentence the person asking confirms, and the check that there is something true to say. */
async function nudgeFacts(db: Db, userId: string, now: Date) {
  const person = await db.user.findUnique({ where: { id: userId }, select: { id: true, name: true, email: true, status: true } });
  if (!person || person.status !== "ACTIVE" || isServiceAccount(person.email)) throw notFound("That person does not have an active account");
  const day = nairobiIsoDay(now);
  return { person: { ...person, addressAs: await savedAddress(db, userId) }, day, display: person.name ?? person.email, ...split(await openTasks(db, day, userId), day) };
}

export async function describeNudge(db: Db, userId: string, now = new Date()) {
  const { display, overdue, today } = await nudgeFacts(db, userId, now);
  return `Send ${display} a message about ${list([overdue.length > 0 && plural(overdue.length, "overdue task"), today.length > 0 && `${plural(today.length, "task")} due today`]) || "their tasks"}.`;
}

/** Calls one person out, privately, on what their own records show. Once a day each, and never about someone who is on time. */
export async function nudgePerson(db: PrismaClient, actor: AuthUser, userId: string, now = new Date()) {
  if (!hasPermission(actor, "dashboard.read")) throw forbidden();
  await requireDatabase(db, "sekani");
  if (userId === actor.id) throw badRequest("That is you. Your own tasks are on this page");
  const { person, day, display, overdue, today, oldestDays } = await nudgeFacts(db, userId, now);
  if (!overdue.length && !today.length) throw conflict(`${display} has nothing overdue or due today, so there is nothing to raise`);
  const sender = await db.user.findUniqueOrThrow({ where: { id: actor.id }, select: { name: true, email: true } });
  const body = [
    hail("I need your attention", addressWord(person)), `${sender.name ?? sender.email} asked me to raise this with you.`,
    overdue.length > 0 && `${plural(overdue.length, "task of yours is", "tasks of yours are")} overdue. The oldest is ${quote(overdue[0])}, ${plural(oldestDays, "day")} late.`,
    today.length > 0 && `${plural(today.length, "task is", "tasks are")} due today, starting with ${quote(today[0])}.`,
    "Finish it, or tell your lead what is in the way and when it will be done.",
  ].filter(Boolean).join(" ");
  try {
    await db.$transaction(async (tx) => {
      await deliver(tx, { userId, kind: "NUDGE", title: "Your tasks need attention", body, dedupeKey: `NUDGE:${userId}:${day}`, sentById: actor.id });
      await audit(tx, { actorId: actor.id, action: "sekani.nudge", entity: "User", entityId: userId, meta: { overdue: overdue.length, dueToday: today.length } });
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw conflict(`I have already messaged ${display} today`);
    throw error;
  }
  return { userId, name: display };
}
