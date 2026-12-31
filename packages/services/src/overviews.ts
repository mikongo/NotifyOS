import type { Prisma, PrismaClient } from "@prisma/client";
import Decimal from "decimal.js";
import { documentAccessFilter, NO_MARKETING_DRAFTS } from "./documents";
import { forbidden } from "./errors";
import { calendarItems, listTasks } from "./projects";
import { hasPermission, type AuthUser } from "./rbac";

/**
 * Read-only figures for the section landing pages. Each function checks its own permission. Money is added with Decimal
 * and returned as strings, in KES only: nothing is converted, and other currencies are flagged instead. These are not
 * accounting figures; those come from reports.ts.
 */

const DAY = 86_400_000;
const zero = () => new Decimal(0);

function allow(user: AuthUser, permission: string) {
  if (!hasPermission(user, permission)) throw forbidden();
}

const startOfDay = (date: Date) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
const monthStart = (date: Date, back = 0) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - back, 1));
const quarterStart = (date: Date, back = 0) => new Date(Date.UTC(date.getUTCFullYear(), (Math.floor(date.getUTCMonth() / 3) - back) * 3, 1));
const monthName = (date: Date) => date.toLocaleString("en-GB", { month: "short", timeZone: "UTC" });
const within = (date: Date | null | undefined, from: Date, to: Date) => !!date && date >= from && date < to;

/** The last `count` calendar months, oldest first. */
function months(now: Date, count = 6) {
  return Array.from({ length: count }, (_, index) => {
    const from = monthStart(now, count - 1 - index);
    return { key: from.toISOString().slice(0, 7), label: monthName(from), from, to: monthStart(now, count - 2 - index) };
  });
}

/** Monday to Sunday of this week. */
function weekDays(now: Date) {
  const monday = new Date(startOfDay(now).getTime() - ((now.getUTCDay() + 6) % 7) * DAY);
  return ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((label, index) => ({ label, from: new Date(monday.getTime() + index * DAY), to: new Date(monday.getTime() + (index + 1) * DAY) }));
}

/** Counts by name, largest first, keeping the first few and adding the rest together. */
function tally(names: (string | null | undefined)[], keep = 3, blank = "Not recorded") {
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name?.trim() || blank, (counts.get(name?.trim() || blank) ?? 0) + 1);
  const rows = [...counts].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  if (rows.length <= keep + 1) return rows;
  return [...rows.slice(0, keep), { label: "Other", count: rows.slice(keep).reduce((sum, row) => sum + row.count, 0) }];
}

// ---- CRM -------------------------------------------------------------------------------------------------------

export async function crmOverview(db: PrismaClient, user: AuthUser, now = new Date()) {
  allow(user, "crm.read");
  const thisMonth = monthStart(now);
  const today = startOfDay(now);
  const [contacts, organisations, leads, due] = await Promise.all([
    db.contact.findMany({ where: { archivedAt: null }, select: { createdAt: true } }),
    db.organisation.findMany({ where: { archivedAt: null }, select: { createdAt: true, industry: true } }),
    db.lead.findMany({ where: { archivedAt: null }, select: { createdAt: true, source: true } }),
    db.activity.findMany({
      where: { completedAt: null, dueAt: { lt: new Date(today.getTime() + DAY) } }, orderBy: { dueAt: "asc" }, take: 500,
      select: { id: true, subject: true, dueAt: true, organisationId: true, contact: { select: { name: true } }, organisation: { select: { name: true } }, lead: { select: { name: true } } },
    }),
  ]);
  return {
    contacts: contacts.length, newContacts: contacts.filter((row) => row.createdAt >= thisMonth).length,
    organisations: organisations.length, newOrganisations: organisations.filter((row) => row.createdAt >= thisMonth).length,
    newLeads: leads.filter((row) => row.createdAt >= thisMonth).length,
    leadsBefore: leads.filter((row) => within(row.createdAt, monthStart(now, 1), thisMonth)).length,
    due: due.length, late: due.filter((row) => row.dueAt! < today).length,
    byMonth: months(now).map((month) => ({ label: month.label, count: contacts.filter((row) => within(row.createdAt, month.from, month.to)).length })),
    leadSources: tally(leads.map((row) => row.source)),
    industries: tally(organisations.map((row) => row.industry)),
    followUps: due.slice(0, 5).map((row) => ({
      id: row.id, who: row.contact?.name ?? row.lead?.name ?? row.organisation?.name ?? "No contact", subject: row.subject,
      late: row.dueAt! < today, organisationId: row.organisationId,
    })),
  };
}

// ---- Sales -----------------------------------------------------------------------------------------------------

const OPEN = ["NEW", "QUALIFIED", "PROPOSAL", "NEGOTIATION"] as const;

async function deals(db: PrismaClient) {
  return db.opportunity.findMany({
    select: {
      id: true, title: true, stage: true, value: true, currency: true, probability: true, expectedCloseDate: true, closedAt: true,
      ownerId: true, owner: { select: { name: true, email: true } }, organisation: { select: { name: true } }, convertedLead: { select: { source: true } },
    },
  });
}

type Deal = Awaited<ReturnType<typeof deals>>[number];

const total = (rows: Deal[]) => rows.reduce((sum, row) => sum.plus(row.value.toString()), zero()).toFixed(2);
const wonBetween = (rows: Deal[], from: Date, to: Date) => rows.filter((row) => row.stage === "WON" && row.currency === "KES" && within(row.closedAt, from, to));

/** Won value by the source of the lead each deal came from. */
function sources(rows: Deal[]) {
  const sums = new Map<string, Decimal>();
  for (const row of rows) {
    const name = row.convertedLead?.source?.trim() || "Not recorded";
    sums.set(name, (sums.get(name) ?? zero()).plus(row.value.toString()));
  }
  const sorted = [...sums].sort((a, b) => b[1].comparedTo(a[1]));
  const top = sorted.length > 4 ? [...sorted.slice(0, 3), ["Other", sorted.slice(3).reduce((sum, row) => sum.plus(row[1]), zero())] as [string, Decimal]] : sorted;
  return top.map(([label, amount]) => ({ label, amount: amount.toFixed(2) }));
}

function byStage(rows: Deal[]) {
  return OPEN.map((stage) => {
    const here = rows.filter((row) => row.stage === stage && row.currency === "KES");
    return { stage, count: here.length, amount: total(here) };
  });
}

/** A target is drawn against a month only when it covers exactly that month. */
async function monthlyTargets(db: PrismaClient, now: Date) {
  const targets = await db.salesTarget.findMany({ where: { ownerId: null, currency: "KES", periodEnd: { gte: monthStart(now, 5) } } });
  const day = (date: Date) => date.toISOString().slice(0, 10);
  return months(now).map((month) => {
    const last = new Date(month.to.getTime() - DAY);
    const match = targets.find((row) => day(row.periodStart) === day(month.from) && day(row.periodEnd) === day(last));
    return match ? match.amount.toFixed(2) : null;
  });
}

async function wonByMonth(db: PrismaClient, rows: Deal[], now: Date) {
  const targets = await monthlyTargets(db, now);
  return months(now).map((month, index) => ({ label: month.label, amount: total(wonBetween(rows, month.from, month.to)), target: targets[index] }));
}

export async function salesOverview(db: PrismaClient, user: AuthUser, now = new Date()) {
  allow(user, "sales.read");
  const rows = await deals(db);
  const end = new Date(now.getTime() + 1);
  const open = rows.filter((row) => (OPEN as readonly string[]).includes(row.stage));
  const openKes = open.filter((row) => row.currency === "KES");
  const rate = (from: Date, to: Date) => {
    const closed = rows.filter((row) => (row.stage === "WON" || row.stage === "LOST") && within(row.closedAt, from, to));
    return closed.length ? Math.round((closed.filter((row) => row.stage === "WON").length * 100) / closed.length) : null;
  };
  const byMonth = await wonByMonth(db, rows, now);
  const current = byMonth.at(-1)!;
  return {
    won: total(wonBetween(rows, new Date(end.getTime() - 30 * DAY), end)),
    wonBefore: total(wonBetween(rows, new Date(end.getTime() - 60 * DAY), new Date(end.getTime() - 30 * DAY))),
    pipeline: total(openKes), openCount: openKes.length,
    weighted: openKes.reduce((sum, row) => sum.plus(new Decimal(row.value.toString()).mul(row.probability).div(100)), zero()).toFixed(2),
    winRate: rate(new Date(end.getTime() - 90 * DAY), end),
    winRateBefore: rate(new Date(end.getTime() - 180 * DAY), new Date(end.getTime() - 90 * DAY)),
    otherCurrencies: rows.some((row) => row.currency !== "KES"),
    byMonth,
    bestMonth: new Decimal(current.amount).gt(0) && byMonth.every((month) => new Decimal(current.amount).gte(month.amount)) ? current.label : null,
    stages: byStage(open),
    closing: open.filter((row) => row.expectedCloseDate).sort((a, b) => a.expectedCloseDate!.getTime() - b.expectedCloseDate!.getTime()).slice(0, 5)
      .map((row) => ({ id: row.id, title: row.title, organisation: row.organisation.name, stage: row.stage, amount: row.value.toFixed(2), currency: row.currency, date: row.expectedCloseDate! })),
    sources: sources(wonBetween(rows, monthStart(now, 11), end)),
  };
}

// ---- Executive dashboard ---------------------------------------------------------------------------------------

export type DirectorPeriod = "7d" | "30d" | "quarter" | "12m";

/** The sales cards on the Executive Dashboard. */
export async function directorSales(db: PrismaClient, user: AuthUser, period: DirectorPeriod, now = new Date()) {
  allow(user, "dashboard.read");
  allow(user, "sales.read");
  const rows = await deals(db);
  const end = new Date(startOfDay(now).getTime() + DAY);
  const from = period === "quarter" ? quarterStart(now) : new Date(end.getTime() - ({ "7d": 7, "30d": 30, "12m": 365 }[period]) * DAY);
  const length = end.getTime() - from.getTime();
  const before = new Date(from.getTime() - length);
  const count = { "7d": 7, "30d": 5, quarter: 6, "12m": 12 }[period];
  const step = length / count;
  // Running totals, so the two lines can be compared as the period goes on.
  const line = (start: Date) => Array.from({ length: count }, (_, index) => total(wonBetween(rows, start, new Date(start.getTime() + (index + 1) * step))));
  const here = wonBetween(rows, from, end);

  const owners = new Map<string, { name: string; amount: Decimal }>();
  for (const row of here) {
    if (!row.ownerId) continue;
    const entry = owners.get(row.ownerId) ?? { name: row.owner?.name ?? row.owner?.email ?? "Unknown", amount: zero() };
    owners.set(row.ownerId, { ...entry, amount: entry.amount.plus(row.value.toString()) });
  }
  const goals = await db.salesTarget.findMany({ where: { ownerId: { in: [...owners.keys()] }, currency: "KES", periodStart: { lte: now }, periodEnd: { gte: startOfDay(now) } } });
  return {
    total: total(here), previousTotal: total(wonBetween(rows, before, from)),
    line: line(from), previousLine: line(before),
    labels: Array.from({ length: count }, (_, index) => {
      const date = new Date(from.getTime() + (index + 1) * step - DAY);
      return period === "12m" ? monthName(date) : `${date.getUTCDate()} ${monthName(date)}`;
    }),
    stages: byStage(rows),
    openCount: rows.filter((row) => row.currency === "KES" && (OPEN as readonly string[]).includes(row.stage)).length,
    pipeline: total(rows.filter((row) => row.currency === "KES" && (OPEN as readonly string[]).includes(row.stage))),
    team: [...owners].map(([id, entry]) => ({ id, name: entry.name, amount: entry.amount.toFixed(2), goal: goals.find((goal) => goal.ownerId === id)?.amount.toFixed(2) ?? null }))
      .sort((a, b) => new Decimal(b.amount).comparedTo(a.amount)).slice(0, 3),
    sources: sources(here),
    byMonth: await wonByMonth(db, rows, now),
    otherCurrencies: rows.some((row) => row.currency !== "KES"),
  };
}

export async function callsThisWeek(db: PrismaClient, user: AuthUser, now = new Date()) {
  allow(user, "dashboard.read");
  allow(user, "crm.read");
  const days = weekDays(now);
  const calls = await db.activity.findMany({ where: { type: "CALL", createdAt: { gte: days[0].from, lt: days[6].to } }, select: { createdAt: true } });
  return days.map((day) => ({ label: day.label, count: calls.filter((call) => within(call.createdAt, day.from, day.to)).length }));
}

// ---- Projects --------------------------------------------------------------------------------------------------

export async function projectsOverview(db: PrismaClient, user: AuthUser, now = new Date()) {
  allow(user, "projects.read");
  const today = startOfDay(now);
  const nextWeek = new Date(today.getTime() + 7 * DAY);
  const days = weekDays(now);
  const [projects, finished] = await Promise.all([
    db.project.findMany({
      where: { status: { in: ["PLANNING", "ACTIVE"] } }, orderBy: { updatedAt: "desc" },
      select: { id: true, name: true, dueDate: true, startDate: true, createdAt: true, tasks: { select: { status: true, dueDate: true } }, milestones: { select: { id: true, name: true, dueDate: true, completedAt: true } } },
    }),
    db.task.findMany({ where: { projectId: { not: null }, completedAt: { gte: new Date(days[0].from.getTime() - 21 * DAY) } }, select: { completedAt: true } }),
  ]);
  const overdue = (row: { dueDate: Date | null }) => !!row.dueDate && row.dueDate < today;
  const rows = projects.map((project) => {
    const open = project.tasks.filter((task) => task.status !== "DONE");
    const health = overdue(project) ? "Late" : open.some(overdue) || project.milestones.some((m) => !m.completedAt && overdue(m)) ? "At risk" : "On track";
    return { id: project.id, name: project.name, health, done: project.tasks.length - open.length, tasks: project.tasks.length, open };
  });
  const openTasks = rows.flatMap((row) => row.open);
  return {
    active: rows.length, startedThisMonth: projects.filter((p) => (p.startDate ?? p.createdAt) >= monthStart(now)).length,
    onTrack: rows.filter((row) => row.health === "On track").length,
    atRisk: rows.filter((row) => row.health === "At risk").length,
    late: rows.filter((row) => row.health === "Late").length,
    dueThisWeek: openTasks.filter((task) => within(task.dueDate, today, nextWeek)).length,
    overdueTasks: openTasks.filter(overdue).length,
    byWeek: [3, 2, 1, 0].map((back) => {
      const from = new Date(days[0].from.getTime() - back * 7 * DAY);
      return { label: back === 0 ? "This week" : `${from.getUTCDate()} ${monthName(from)}`, count: finished.filter((t) => within(t.completedAt, from, new Date(from.getTime() + 7 * DAY))).length };
    }),
    progress: rows.slice(0, 5).map((row) => ({ id: row.id, name: row.name, done: row.done, tasks: row.tasks })),
    deadlines: projects.flatMap((p) => p.milestones.filter((m) => !m.completedAt && m.dueDate && m.dueDate >= today).map((m) => ({ id: m.id, project: p.name, projectId: p.id, name: m.name, date: m.dueDate! })))
      .sort((a, b) => a.date.getTime() - b.date.getTime()).slice(0, 5),
  };
}

// ---- Partnerships ----------------------------------------------------------------------------------------------

export async function partnershipsOverview(db: PrismaClient, user: AuthUser, now = new Date()) {
  allow(user, "partnerships.read");
  const today = startOfDay(now);
  const soon = new Date(today.getTime() + 60 * DAY);
  const partners = await db.partner.findMany({
    where: { archivedAt: null },
    select: { id: true, name: true, type: true, status: true, createdAt: true, nextFollowUpAt: true, agreements: { select: { endDate: true } } },
  });
  return {
    active: partners.filter((p) => p.status === "ACTIVE").length,
    inTalks: partners.filter((p) => p.status === "PROSPECT").length,
    overdue: partners.filter((p) => p.nextFollowUpAt && p.nextFollowUpAt < today).length,
    renewals: partners.flatMap((p) => p.agreements).filter((a) => within(a.endDate, today, soon)).length,
    byQuarter: [3, 2, 1, 0].map((back) => {
      const from = quarterStart(now, back);
      return { label: `Q${Math.floor(from.getUTCMonth() / 3) + 1} ${from.getUTCFullYear()}`, count: partners.filter((p) => within(p.createdAt, from, quarterStart(now, back - 1))).length };
    }),
    statuses: (["PROSPECT", "ACTIVE", "PAUSED", "ENDED"] as const).map((status) => ({ status, count: partners.filter((p) => p.status === status).length })),
    types: tally(partners.map((p) => p.type)),
    followUps: partners.filter((p) => p.nextFollowUpAt).sort((a, b) => a.nextFollowUpAt!.getTime() - b.nextFollowUpAt!.getTime()).slice(0, 5)
      .map((p) => ({ id: p.id, name: p.name, date: p.nextFollowUpAt!, overdue: p.nextFollowUpAt! < today })),
    total: partners.length,
  };
}

// ---- Documents -------------------------------------------------------------------------------------------------

export async function documentsOverview(db: PrismaClient, user: AuthUser, now = new Date()) {
  allow(user, "documents.read");
  const where: Prisma.DocumentWhereInput = { AND: [documentAccessFilter(user), { archivedAt: null }, NO_MARKETING_DRAFTS] };
  const documents = await db.document.findMany({
    where, orderBy: { updatedAt: "desc" },
    select: { id: true, title: true, category: true, ownerId: true, createdAt: true, updatedAt: true, currentVersion: { select: { version: true, parseStatus: true } } },
  });
  return {
    total: documents.length,
    addedThisMonth: documents.filter((d) => d.createdAt >= monthStart(now)).length,
    unreadable: documents.filter((d) => d.currentVersion?.parseStatus === "FAILED").length,
    mine: documents.filter((d) => d.ownerId === user.id).length,
    byMonth: months(now).map((month) => ({ label: month.label, count: documents.filter((d) => within(d.createdAt, month.from, month.to)).length })),
    mostUpdated: [...documents].sort((a, b) => (b.currentVersion?.version ?? 0) - (a.currentVersion?.version ?? 0)).slice(0, 4)
      .map((d) => ({ id: d.id, title: d.title, versions: d.currentVersion?.version ?? 1 })),
    recent: documents.slice(0, 5).map((d) => ({ id: d.id, title: d.title, category: d.category, updatedAt: d.updatedAt })),
    categories: tally(documents.map((d) => d.category), 3, "No category"),
  };
}

// ---- Tasks and calendar ----------------------------------------------------------------------------------------

export async function tasksOverview(db: PrismaClient, user: AuthUser, now = new Date()) {
  allow(user, "tasks.read");
  const today = startOfDay(now);
  const tomorrow = new Date(today.getTime() + DAY);
  const days = weekDays(now);
  const [mine, items] = await Promise.all([
    listTasks(db, user, { assigneeId: user.id }),
    calendarItems(db, user, { from: today, to: new Date(tomorrow.getTime() - 1) }),
  ]);
  const open = mine.filter((task) => task.status !== "DONE");
  return {
    open: open.length,
    dueToday: open.filter((task) => within(task.dueDate, today, tomorrow)).length,
    meetingsToday: items.filter((item) => item.kind === "Event").length,
    overdue: open.filter((task) => task.dueDate && task.dueDate < today).length,
    finished: days.map((day) => ({ label: day.label, count: mine.filter((task) => within(task.completedAt, day.from, day.to)).length })),
    byProject: tally(open.map((task) => task.project?.name), 3, "No project"),
    today: items.filter((item) => !item.done).slice(0, 6).map((item) => ({ key: item.key, title: item.title, kind: item.kind, href: item.href, startsAt: item.kind === "Event" ? item.date : null })),
    priorities: (["HIGH", "MEDIUM", "LOW"] as const).map((priority) => ({ priority, count: open.filter((task) => task.priority === priority).length })),
  };
}
