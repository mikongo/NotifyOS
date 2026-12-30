import type { PrismaClient } from "@prisma/client";
import { approvalsVisibleTo } from "./approvals";
import { emailsWaiting } from "./email-inbox";
import { nairobiDay } from "./fundraising";
import { hasPermission, type AuthUser } from "./rbac";
import { databaseReady } from "./readiness";

/** What is waiting for this person, by menu item. Only what they could open and act on themselves is counted. */
export async function navCounts(db: PrismaClient, user: AuthUser, now = new Date()) {
  const can = (permission: string) => hasPermission(user, permission);
  const [ai, approvals, tasks, email] = await Promise.all([
    databaseReady(db, "sekani").then((ready) => (ready ? db.sekaniMessage.count({ where: { userId: user.id, readAt: null } }) : 0)),
    // Nobody can decide their own request, so those are not waiting for them.
    can("approvals.decide") ? db.approvalRequest.count({ where: { status: "PENDING", requestedBy: { not: user.id }, ...approvalsVisibleTo(user) } }) : 0,
    can("tasks.read") ? db.task.count({ where: { assigneeId: user.id, status: { not: "DONE" }, dueDate: { lte: nairobiDay(now) }, ...(can("projects.read") ? {} : { projectId: null }) } }) : 0,
    can("email.read") ? emailsWaiting(db) : 0,
  ]);
  return { ai, approvals, tasks, email };
}
