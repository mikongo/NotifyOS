import { approvalsVisibleTo } from "./approvals";
import type { PrismaClient } from "@prisma/client";
import { hasPermission, type AuthUser } from "./rbac";
import { REMOVED_TEXT } from "./settings";

/**
 * Sekani's check-in when someone opens it: what is overdue, what is due soon, what is waiting for their decision,
 * and what they last talked about. Built from the database, not the model, so it is instant, free and exact.
 */

const nairobi = (when: Date, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi", ...options }).format(when);
const isoDay = (when: Date) => nairobi(when, { year: "numeric", month: "2-digit", day: "2-digit" });

function greeting(now: Date) {
  const hour = Number(nairobi(now, { hour: "2-digit", hourCycle: "h23" }));
  return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}

/** Task due dates are stored as midnight UTC on the day, so their day is the UTC date. */
const dueDay = (due: Date) => due.toISOString().slice(0, 10);

export async function sekaniCheckIn(db: PrismaClient, user: AuthUser, now = new Date()) {
  const today = isoDay(now);
  const tomorrow = isoDay(new Date(now.getTime() + 86400000));
  const profile = await db.user.findUnique({ where: { id: user.id }, select: { name: true } });
  const firstName = profile?.name?.trim().split(/\s+/)[0] || null;

  const tasks = hasPermission(user, "tasks.read")
    ? await db.task.findMany({
      where: { assigneeId: user.id, status: { not: "DONE" }, dueDate: { not: null, lt: new Date(`${tomorrow}T23:59:59.999Z`) } },
      orderBy: { dueDate: "asc" }, take: 20,
      select: { id: true, title: true, dueDate: true, project: { select: { name: true } } },
    })
    : [];
  const shape = (task: (typeof tasks)[number]) => ({ id: task.id, title: task.title, dueDate: dueDay(task.dueDate!), project: task.project?.name ?? null });
  const overdue = tasks.filter((task) => dueDay(task.dueDate!) < today).map(shape);
  const dueSoon = tasks.filter((task) => dueDay(task.dueDate!) >= today).map((task) => ({ ...shape(task), when: dueDay(task.dueDate!) === today ? "today" as const : "tomorrow" as const }));

  // Someone can never decide their own request, so those are not "waiting for you".
  const approvalsWaiting = hasPermission(user, "approvals.decide")
    ? await db.approvalRequest.count({ where: { status: "PENDING", requestedBy: { not: user.id }, ...approvalsVisibleTo(user) } })
    : 0;
  const unreadNotifications = await db.notification.count({ where: { userId: user.id, readAt: null } });

  const last = await db.agentRun.findFirst({
    where: { userId: user.id, parentRunId: null, status: "COMPLETED", input: { not: REMOVED_TEXT } },
    orderBy: { startedAt: "desc" }, select: { input: true, startedAt: true, conversationId: true, agent: { select: { key: true, name: true } } },
  });
  const lastConversation = last ? {
    agentKey: last.agent.key, agentName: last.agent.name, startedAt: last.startedAt,
    topic: last.input.length > 120 ? `${last.input.slice(0, 117)}...` : last.input,
  } : null;

  const suggestions = [
    ...(overdue.length ? ["Help me plan my overdue tasks"] : []),
    ...(lastConversation ? ["Follow up on what we talked about last time"] : []),
    "What does this page do?",
    "Give me a quick tour of Notify OS",
    ...(approvalsWaiting ? ["What is waiting for my approval?"] : []),
  ].slice(0, 4);

  return { greeting: greeting(now), firstName, today, overdue: overdue.slice(0, 5), overdueCount: overdue.length, dueSoon: dueSoon.slice(0, 5), approvalsWaiting, unreadNotifications, lastConversation, suggestions };
}
