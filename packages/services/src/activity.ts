import type { PrismaClient, Prisma, Task } from "@prisma/client";
import { audit, type Db } from "./audit";
import { notFound, badRequest } from "./errors";
import { notify } from "./notifications";
import { databaseReady, requireDatabase } from "./readiness";
import { isServiceAccount } from "./service-accounts";

/** A department is the role its people hold. TEAM_MEMBER and the director roles are not departments. */
export const DEPARTMENTS = ["BUSINESS_DEVELOPMENT", "FINANCE", "PROJECT_MANAGER", "MARKETING", "HR", "FUNDRAISING"] as const;
const DIRECTOR_ROLES = ["SUPER_ADMIN", "FOUNDER_DIRECTOR"];

const MINUTE = 60_000;
/** Open pages ask for notifications every minute while visible, so five minutes of silence means they have left. */
export const ACTIVE_WITHIN = 5 * MINUTE;

/** Undefined until the database can record sessions; signing in must work either way. */
export async function startSession(db: PrismaClient, userId: string) {
  if (!await databaseReady(db, "activity")) return undefined;
  const { id } = await db.userSession.create({ data: { userId }, select: { id: true } });
  return id;
}

/** At most one write a minute per session. */
export async function touchSession(db: PrismaClient, id: string, userId: string, now = new Date()) {
  if (!await databaseReady(db, "activity")) return;
  await db.userSession.updateMany({ where: { id, userId, endedAt: null, lastSeenAt: { lt: new Date(now.getTime() - MINUTE) } }, data: { lastSeenAt: now } });
}

export async function endSession(db: PrismaClient, id: string, now = new Date()) {
  if (!await databaseReady(db, "activity")) return;
  const session = await db.userSession.findFirst({ where: { id, endedAt: null }, select: { userId: true } });
  if (!session) return;
  await db.userSession.update({ where: { id }, data: { endedAt: now, lastSeenAt: now } });
  await audit(db, { actorId: session.userId, action: "auth.logout", entity: "User", entityId: session.userId });
}

export async function teamActivity(db: PrismaClient, input: { days?: number; now?: Date } = {}) {
  const now = input.now ?? new Date();
  const since = new Date(now.getTime() - (input.days ?? 14) * 24 * 60 * MINUTE);
  if (!await databaseReady(db, "activity")) {
    const people = await db.user.findMany({ where: { status: "ACTIVE" }, orderBy: { email: "asc" }, select: { id: true, email: true, name: true, lastLoginAt: true } });
    return { people: people.filter((u) => !isServiceAccount(u.email)).map((u) => ({ id: u.id, name: u.name ?? u.email, email: u.email, active: false, lastSeenAt: u.lastLoginAt })), sessions: [] };
  }
  const [users, sessions] = await Promise.all([
    db.user.findMany({
      where: { status: "ACTIVE" }, orderBy: { email: "asc" },
      select: { id: true, email: true, name: true, lastLoginAt: true, sessions: { orderBy: { lastSeenAt: "desc" }, take: 1, select: { lastSeenAt: true } } },
    }),
    db.userSession.findMany({
      where: { startedAt: { gte: since } }, orderBy: { startedAt: "desc" }, take: 300,
      select: { id: true, startedAt: true, lastSeenAt: true, endedAt: true, user: { select: { email: true, name: true } } },
    }),
  ]);
  const active = (lastSeenAt: Date, endedAt: Date | null) => !endedAt && now.getTime() - lastSeenAt.getTime() < ACTIVE_WITHIN;
  const openRecently = await db.userSession.findMany({ where: { endedAt: null, lastSeenAt: { gt: new Date(now.getTime() - ACTIVE_WITHIN) } }, select: { userId: true } });
  const online = new Set(openRecently.map((s) => s.userId));
  return {
    people: users.filter((u) => !isServiceAccount(u.email))
      .map((u) => ({ id: u.id, name: u.name ?? u.email, email: u.email, active: online.has(u.id), lastSeenAt: u.sessions[0]?.lastSeenAt ?? u.lastLoginAt }))
      .sort((a, b) => Number(b.active) - Number(a.active) || (b.lastSeenAt?.getTime() ?? 0) - (a.lastSeenAt?.getTime() ?? 0)),
    sessions: sessions.map((s) => ({ id: s.id, name: s.user.name ?? s.user.email, startedAt: s.startedAt, lastSeenAt: s.lastSeenAt, endedAt: s.endedAt, active: active(s.lastSeenAt, s.endedAt) })),
  };
}

/** Which departments each person leads, by user id. */
export async function leadDepartments(db: PrismaClient) {
  if (!await databaseReady(db, "activity")) return new Map<string, string[]>();
  const rows = await db.$queryRaw<{ id: string; departments: string[] }[]>`SELECT "id"::text AS "id", "leadsDepartments" AS "departments" FROM "User" WHERE cardinality("leadsDepartments") > 0`;
  return new Map(rows.map((row) => [row.id, row.departments]));
}

export async function setLeadDepartments(db: PrismaClient, actorId: string, userId: string, departments: string[]) {
  if (departments.some((d) => !(DEPARTMENTS as readonly string[]).includes(d))) throw badRequest("Unknown department");
  await requireDatabase(db, "activity");
  if (!await db.user.findUnique({ where: { id: userId }, select: { id: true } })) throw notFound("User not found");
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`UPDATE "User" SET "leadsDepartments" = ${[...new Set(departments)]}::text[], "updatedAt" = now() WHERE "id" = ${userId}::uuid`;
    await audit(tx, { actorId, action: "user.leads_change", entity: "User", entityId: userId, meta: { departments } });
  });
}

/**
 * Tells directors, and the leads of the assignee's departments, that a task is done. Once per task: reopening and
 * finishing it again says nothing. The person who ticked it off is not told.
 */
export async function announceTaskDone(tx: Prisma.TransactionClient, actor: { id: string }, task: Task) {
  if (await tx.auditLog.findFirst({ where: { action: "task.completed", entity: "Task", entityId: task.id }, select: { id: true } })) return;
  await audit(tx as Db, { actorId: actor.id, action: "task.completed", entity: "Task", entityId: task.id });

  const doer = await tx.user.findUnique({ where: { id: task.assigneeId ?? actor.id }, select: { name: true, email: true, roles: { select: { role: { select: { name: true } } } } } });
  if (!doer) return;
  const departments = doer.roles.map((r) => (r.role.name === "MARKETING_LEAD" ? "MARKETING" : r.role.name)).filter((name) => (DEPARTMENTS as readonly string[]).includes(name));
  const leads = departments.length && await databaseReady(tx, "activity")
    ? await tx.$queryRaw<{ id: string }[]>`SELECT "id"::text AS "id" FROM "User" WHERE "leadsDepartments" && ${departments}::text[]` : [];
  const recipients = await tx.user.findMany({
    where: {
      status: "ACTIVE", id: { not: actor.id },
      OR: [
        { roles: { some: { role: { name: { in: [...DIRECTOR_ROLES, ...(departments.includes("MARKETING") ? ["MARKETING_LEAD"] : [])] } } } } },
        { id: { in: leads.map((lead) => lead.id) } },
      ],
    },
    select: { id: true, email: true, roles: { select: { role: { select: { permissions: { select: { permission: { select: { key: true } } } } } } } } },
  });
  for (const user of recipients) {
    if (isServiceAccount(user.email)) continue;
    // A lead who cannot open projects is told a task was finished, without its title.
    const seesProjects = user.roles.some((r) => r.role.permissions.some((p) => p.permission.key === "*" || p.permission.key === "projects.read"));
    const visible = !task.projectId || seesProjects;
    await notify(tx as Db, {
      userId: user.id,
      title: "Task completed",
      body: `${doer.name ?? doer.email} finished ${visible ? `"${task.title}"` : "a project task"}.`,
      href: task.projectId ? (seesProjects ? `/projects/${task.projectId}` : undefined) : "/tasks/all",
    });
  }
}
