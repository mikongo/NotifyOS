import type { EmployeeStatus, PrismaClient } from "@prisma/client";
import { audit } from "./audit";
import { badRequest, conflict, forbidden, notFound } from "./errors";
import { nextDocumentNumber } from "./numbering";
import { hasPermission, type AuthUser } from "./rbac";
import { decryptSecret, encryptSecret } from "./secrets";

/**
 * HR data. Every function requires an explicit HR permission, checked here as well as on the route, so a future caller such
 * as an AI agent cannot reach this data by accident. AI_SERVICE and agents hold no hr.* permission. Sensitive fields are
 * encrypted at rest, need hr.sensitive, and each read is audited.
 */

export function requireHr(actor: AuthUser, permission: "hr.read" | "hr.write" | "hr.sensitive") {
  if (!hasPermission(actor, permission)) throw forbidden();
}

export type EmployeeInput = {
  fullName: string; userId?: string | null; workEmail?: string | null; phone?: string | null; jobTitle?: string | null; department?: string | null;
  employmentType?: string | null; startDate?: Date | null; endDate?: Date | null; status?: EmployeeStatus;
};

export type SensitiveFields = {
  nationalId?: string | null; kraPin?: string | null; nssfNumber?: string | null; shaNumber?: string | null;
  bankName?: string | null; bankAccount?: string | null; salary?: string | null; emergencyContact?: string | null;
};

export async function listEmployees(db: PrismaClient, actor: AuthUser) {
  requireHr(actor, "hr.read");
  return db.employee.findMany({
    orderBy: { fullName: "asc" }, take: 500,
    select: { id: true, employeeNumber: true, fullName: true, workEmail: true, jobTitle: true, department: true, employmentType: true, startDate: true, status: true },
  });
}

export async function getEmployee(db: PrismaClient, actor: AuthUser, id: string) {
  requireHr(actor, "hr.read");
  const employee = await db.employee.findUnique({
    where: { id },
    select: {
      id: true, employeeNumber: true, userId: true, fullName: true, workEmail: true, phone: true, jobTitle: true, department: true, employmentType: true, startDate: true, endDate: true, status: true,
      sensitive: true, user: { select: { email: true } }, leave: { orderBy: { startDate: "desc" }, take: 50, include: { decidedBy: { select: { email: true, name: true } } } },
      documents: { where: { archivedAt: null }, select: { id: true, title: true, category: true, createdAt: true }, orderBy: { createdAt: "desc" } },
    },
  });
  if (!employee) throw notFound("Employee not found");
  const { sensitive, ...rest } = employee;
  await audit(db, { actorId: actor.id, action: "employee.view", entity: "Employee", entityId: id });
  // Whether it exists, never the value.
  return { ...rest, hasSensitive: !!sensitive };
}

export async function createEmployee(db: PrismaClient, actor: AuthUser, input: EmployeeInput) {
  requireHr(actor, "hr.write");
  if (input.userId && await db.employee.findUnique({ where: { userId: input.userId }, select: { id: true } })) throw conflict("That user is already linked to an employee");
  return db.$transaction(async (tx) => {
    const employeeNumber = await nextDocumentNumber(tx, "EMP");
    const created = await tx.employee.create({ data: { ...input, employeeNumber } });
    await audit(tx, { actorId: actor.id, action: "employee.create", entity: "Employee", entityId: created.id, meta: { employeeNumber } });
    return { id: created.id, employeeNumber };
  });
}

export async function updateEmployee(db: PrismaClient, actor: AuthUser, id: string, input: Partial<EmployeeInput>) {
  requireHr(actor, "hr.write");
  if (input.userId) {
    const linked = await db.employee.findUnique({ where: { userId: input.userId }, select: { id: true } });
    if (linked && linked.id !== id) throw conflict("That user is already linked to an employee");
  }
  await db.$transaction(async (tx) => {
    const updated = await tx.employee.updateMany({ where: { id }, data: input });
    if (updated.count !== 1) throw notFound("Employee not found");
    await audit(tx, { actorId: actor.id, action: "employee.update", entity: "Employee", entityId: id, meta: { fields: Object.keys(input) } });
  });
}

export async function readSensitive(db: PrismaClient, actor: AuthUser, id: string): Promise<SensitiveFields> {
  requireHr(actor, "hr.sensitive");
  const employee = await db.employee.findUnique({ where: { id }, select: { sensitive: true } });
  if (!employee) throw notFound("Employee not found");
  await audit(db, { actorId: actor.id, action: "employee.sensitive_read", entity: "Employee", entityId: id });
  return employee.sensitive ? JSON.parse(decryptSecret(employee.sensitive)) as SensitiveFields : {};
}

/** Merges into what is stored, so saving one field keeps the rest. The audit row lists field names, never values. */
export async function writeSensitive(db: PrismaClient, actor: AuthUser, id: string, input: SensitiveFields) {
  requireHr(actor, "hr.sensitive");
  requireHr(actor, "hr.write");
  const employee = await db.employee.findUnique({ where: { id }, select: { sensitive: true } });
  if (!employee) throw notFound("Employee not found");
  const current = employee.sensitive ? JSON.parse(decryptSecret(employee.sensitive)) as SensitiveFields : {};
  const encrypted = encryptSecret(JSON.stringify({ ...current, ...input }));
  await db.$transaction(async (tx) => {
    await tx.employee.update({ where: { id }, data: { sensitive: encrypted } });
    await audit(tx, { actorId: actor.id, action: "employee.sensitive_write", entity: "Employee", entityId: id, meta: { fields: Object.keys(input) } });
  });
}

// ---- Leave -----------------------------------------------------------------------------------------------------

export async function listLeave(db: PrismaClient, actor: AuthUser) {
  requireHr(actor, "hr.read");
  return db.leaveRequest.findMany({
    orderBy: [{ status: "asc" }, { startDate: "desc" }], take: 200,
    include: { employee: { select: { id: true, fullName: true, userId: true } }, decidedBy: { select: { email: true, name: true } } },
  });
}

export async function requestLeave(db: PrismaClient, actor: AuthUser, input: { employeeId: string; type: string; startDate: Date; endDate: Date; reason?: string | null }) {
  requireHr(actor, "hr.write");
  if (input.endDate < input.startDate) throw badRequest("Leave must end on or after the day it starts");
  const employee = await db.employee.findUnique({ where: { id: input.employeeId }, select: { status: true } });
  if (!employee) throw badRequest("That employee does not exist");
  if (employee.status === "TERMINATED") throw conflict("This employee has left");
  const overlap = await db.leaveRequest.count({ where: { employeeId: input.employeeId, status: { not: "REJECTED" }, startDate: { lte: input.endDate }, endDate: { gte: input.startDate } } });
  if (overlap > 0) throw conflict("This overlaps existing leave for this employee");
  return db.$transaction(async (tx) => {
    const created = await tx.leaveRequest.create({ data: input });
    await audit(tx, { actorId: actor.id, action: "leave.request", entity: "LeaveRequest", entityId: created.id });
    return created;
  });
}

export async function decideLeave(db: PrismaClient, actor: AuthUser, id: string, input: { approved: boolean; note?: string | null }) {
  requireHr(actor, "hr.write");
  const request = await db.leaveRequest.findUnique({ where: { id }, include: { employee: { select: { userId: true } } } });
  if (!request) throw notFound("Leave request not found");
  if (request.employee.userId === actor.id) throw forbidden("You cannot decide your own leave");
  if (!input.approved && !input.note?.trim()) throw badRequest("Give a reason when rejecting");
  await db.$transaction(async (tx) => {
    const claimed = await tx.leaveRequest.updateMany({
      where: { id, status: "PENDING" },
      data: { status: input.approved ? "APPROVED" : "REJECTED", decidedById: actor.id, decidedAt: new Date(), decisionNote: input.note?.trim() || null },
    });
    if (claimed.count !== 1) throw conflict("This request has already been decided");
    await audit(tx, { actorId: actor.id, action: `leave.${input.approved ? "approve" : "reject"}`, entity: "LeaveRequest", entityId: id });
  });
}

/** Head counts and dates for the People landing page: no salary, identifiers or reasons for leave. */
export async function peopleOverview(db: PrismaClient, actor: AuthUser, now = new Date()) {
  requireHr(actor, "hr.read");
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const quarter = (back: number) => new Date(Date.UTC(now.getUTCFullYear(), (Math.floor(now.getUTCMonth() / 3) - back) * 3, 1));
  const [employees, leave] = await Promise.all([
    db.employee.findMany({ select: { id: true, fullName: true, department: true, startDate: true, endDate: true, status: true, createdAt: true } }),
    db.leaveRequest.findMany({
      where: { OR: [{ status: "PENDING" }, { status: "APPROVED", endDate: { gte: today } }] }, orderBy: { startDate: "asc" },
      select: { id: true, status: true, startDate: true, endDate: true, employee: { select: { id: true, fullName: true } } },
    }),
  ]);
  const team = employees.filter((e) => e.status !== "TERMINATED");
  const joined = (e: (typeof employees)[number]) => e.startDate ?? e.createdAt;
  const departments = new Map<string, number>();
  for (const e of team) departments.set(e.department || "Not recorded", (departments.get(e.department || "Not recorded") ?? 0) + 1);
  const approved = leave.filter((row) => row.status === "APPROVED");
  return {
    team: team.length,
    awayToday: new Set(approved.filter((row) => row.startDate <= today).map((row) => row.employee.id)).size,
    requests: leave.filter((row) => row.status === "PENDING").map((row) => ({ id: row.id, name: row.employee.fullName, from: row.startDate, to: row.endDate })),
    joinedThisQuarter: team.filter((e) => joined(e) >= quarter(0)).length,
    byQuarter: [3, 2, 1, 0].map((back) => {
      const end = quarter(back - 1);
      return { label: `Q${Math.floor(quarter(back).getUTCMonth() / 3) + 1} ${quarter(back).getUTCFullYear()}`, count: employees.filter((e) => joined(e) < end && (!e.endDate || e.endDate >= end)).length };
    }),
    joiners: [...team].sort((a, b) => joined(b).getTime() - joined(a).getTime()).slice(0, 4).map((e) => ({ id: e.id, name: e.fullName, date: joined(e) })),
    upcoming: approved.slice(0, 5).map((row) => ({ id: row.id, employeeId: row.employee.id, name: row.employee.fullName, from: row.startDate, to: row.endDate })),
    departments: [...departments].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count),
  };
}
