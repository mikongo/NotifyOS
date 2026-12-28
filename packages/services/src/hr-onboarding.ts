import { Prisma, type ChecklistKind, type PrismaClient } from "@prisma/client";
import { audit } from "./audit";
import { badRequest, conflict, notFound } from "./errors";
import { requireHr } from "./people";
import type { AuthUser } from "./rbac";
import { databaseReady } from "./readiness";

/** Onboarding and offboarding checklists, and the company assets people hold. HR data: every function checks hr.*. */

type Template = { title: string; owner: "HR" | "IT" | "Manager"; offset: number; needsAssetsBack?: boolean };

/** Offsets are days from the start date (onboarding) or the last day (offboarding). HR can add or remove items per person. */
export const CHECKLIST_TEMPLATES: Record<ChecklistKind, Template[]> = {
  ONBOARDING: [
    { title: "Director approves the offer", owner: "HR", offset: -14 },
    { title: "Written contract signed", owner: "HR", offset: -1 },
    { title: "Collect ID, KRA PIN, NSSF and SHA numbers", owner: "HR", offset: -1 },
    { title: "Collect bank or M-Pesa details and next of kin", owner: "HR", offset: -1 },
    { title: "Collect certificates", owner: "HR", offset: -1 },
    { title: "Create work email", owner: "IT", offset: 0 },
    { title: "Invite to Notify OS and set their role", owner: "IT", offset: 0 },
    { title: "Issue laptop and equipment", owner: "IT", offset: 0 },
    { title: "Go through company policies", owner: "HR", offset: 0 },
    { title: "Agree first goals and training plan", owner: "Manager", offset: 7 },
    { title: "Probation review, before month 3", owner: "Manager", offset: 80 },
    { title: "Probation decision, by month 6", owner: "Manager", offset: 170 },
  ],
  OFFBOARDING: [
    { title: "Written notice given or received", owner: "HR", offset: -28 },
    { title: "Hand over work", owner: "Manager", offset: -3 },
    { title: "Return company assets", owner: "IT", offset: 0, needsAssetsBack: true },
    { title: "Remove access to Notify OS, email and other systems", owner: "IT", offset: 0 },
    { title: "Work out final pay, including untaken leave and any service pay", owner: "HR", offset: 0 },
    { title: "Issue certificate of service", owner: "HR", offset: 0 },
    { title: "Mark the employee as left", owner: "HR", offset: 0 },
  ],
};

const addDays = (date: Date, days: number) => new Date(date.getTime() + days * 86_400_000);
const isDuplicate = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

export async function employeeChecklists(db: PrismaClient, actor: AuthUser, employeeId: string) {
  requireHr(actor, "hr.read");
  if (!await databaseReady(db, "hr")) return { items: [], assets: [] };
  const [items, assets] = await Promise.all([
    db.checklistItem.findMany({
      where: { employeeId }, orderBy: [{ kind: "asc" }, { position: "asc" }],
      select: { id: true, kind: true, title: true, owner: true, dueDate: true, doneAt: true, doneBy: { select: { email: true, name: true } } },
    }),
    db.assetAssignment.findMany({
      where: { employeeId, returnedAt: null }, orderBy: { issuedAt: "asc" },
      select: { issuedAt: true, note: true, asset: { select: { id: true, tag: true, name: true } } },
    }),
  ]);
  return { items, assets: assets.map(({ asset, issuedAt, note }) => ({ ...asset, issuedAt, note })) };
}

export async function startChecklist(db: PrismaClient, actor: AuthUser, employeeId: string, input: { kind: ChecklistKind; lastDay?: Date | null }) {
  requireHr(actor, "hr.write");
  const employee = await db.employee.findUnique({ where: { id: employeeId }, select: { startDate: true, endDate: true, status: true } });
  if (!employee) throw notFound("Employee not found");
  const leaving = input.kind === "OFFBOARDING";
  if (!leaving && employee.status === "TERMINATED") throw conflict("This employee has left");
  const from = leaving ? input.lastDay ?? employee.endDate : employee.startDate;
  if (!from) throw badRequest(leaving ? "Give the last working day" : "Record the start date first");
  if (leaving && employee.startDate && from < employee.startDate) throw badRequest("The last day cannot be before the start date");
  try {
    await db.$transaction(async (tx) => {
      if (await tx.checklistItem.count({ where: { employeeId, kind: input.kind } })) throw conflict("This checklist has already been started");
      await tx.checklistItem.createMany({
        data: CHECKLIST_TEMPLATES[input.kind].map((item, position) => ({
          employeeId, kind: input.kind, position, title: item.title, owner: item.owner, dueDate: addDays(from, item.offset), needsAssetsBack: item.needsAssetsBack ?? false,
        })),
      });
      if (leaving) await tx.employee.update({ where: { id: employeeId }, data: { endDate: from } });
      await audit(tx, { actorId: actor.id, action: "checklist.start", entity: "Employee", entityId: employeeId, meta: { kind: input.kind } });
    });
  } catch (error) {
    if (isDuplicate(error)) throw conflict("This checklist has already been started");
    throw error;
  }
}

export async function addChecklistItem(db: PrismaClient, actor: AuthUser, employeeId: string, input: { kind: ChecklistKind; title: string; owner: string; dueDate?: Date | null }) {
  requireHr(actor, "hr.write");
  if (!await db.employee.findUnique({ where: { id: employeeId }, select: { id: true } })) throw notFound("Employee not found");
  try {
    return await db.$transaction(async (tx) => {
      const last = await tx.checklistItem.aggregate({ where: { employeeId, kind: input.kind }, _max: { position: true } });
      const created = await tx.checklistItem.create({ data: { ...input, employeeId, position: (last._max.position ?? -1) + 1 }, select: { id: true } });
      await audit(tx, { actorId: actor.id, action: "checklist.add", entity: "ChecklistItem", entityId: created.id, meta: { employeeId } });
      return created;
    });
  } catch (error) {
    if (isDuplicate(error)) throw conflict("That item is already on this checklist");
    throw error;
  }
}

export async function setChecklistItem(db: PrismaClient, actor: AuthUser, id: string, done: boolean) {
  requireHr(actor, "hr.write");
  await db.$transaction(async (tx) => {
    const item = await tx.checklistItem.findUnique({ where: { id }, select: { employeeId: true, needsAssetsBack: true } });
    if (!item) throw notFound("Checklist item not found");
    if (done && item.needsAssetsBack && await tx.assetAssignment.count({ where: { employeeId: item.employeeId, returnedAt: null } })) {
      throw conflict("Record the return of this employee's assets first");
    }
    await tx.checklistItem.update({ where: { id }, data: { doneAt: done ? new Date() : null, doneById: done ? actor.id : null } });
    await audit(tx, { actorId: actor.id, action: done ? "checklist.done" : "checklist.reopen", entity: "ChecklistItem", entityId: id, meta: { employeeId: item.employeeId } });
  });
}

/** For items that do not apply to someone. A completed item stays, as the record that it happened. */
export async function removeChecklistItem(db: PrismaClient, actor: AuthUser, id: string) {
  requireHr(actor, "hr.write");
  await db.$transaction(async (tx) => {
    const item = await tx.checklistItem.findUnique({ where: { id }, select: { employeeId: true, title: true } });
    if (!item) throw notFound("Checklist item not found");
    const removed = await tx.checklistItem.deleteMany({ where: { id, doneAt: null } });
    if (removed.count !== 1) throw conflict("A completed item cannot be removed");
    await audit(tx, { actorId: actor.id, action: "checklist.remove", entity: "ChecklistItem", entityId: id, meta: { employeeId: item.employeeId, title: item.title } });
  });
}

/** Everyone with something left to do, the most overdue first. */
export async function openChecklists(db: PrismaClient, actor: AuthUser, now = new Date()) {
  requireHr(actor, "hr.read");
  if (!await databaseReady(db, "hr")) return [];
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const items = await db.checklistItem.findMany({
    where: { doneAt: null }, orderBy: { dueDate: { sort: "asc", nulls: "last" } },
    select: { kind: true, dueDate: true, employee: { select: { id: true, fullName: true } } },
  });
  const rows = new Map<string, { employeeId: string; name: string; kind: ChecklistKind; open: number; overdue: number; nextDue: Date | null }>();
  for (const item of items) {
    const key = `${item.employee.id}:${item.kind}`;
    const row = rows.get(key) ?? { employeeId: item.employee.id, name: item.employee.fullName, kind: item.kind, open: 0, overdue: 0, nextDue: item.dueDate };
    row.open += 1;
    if (item.dueDate && item.dueDate < today) row.overdue += 1;
    rows.set(key, row);
  }
  return [...rows.values()];
}

// ---- Assets ----------------------------------------------------------------------------------------------------

export type AssetInput = { tag: string; name: string; category?: string | null; serialNumber?: string | null; notes?: string | null };

export async function listAssets(db: PrismaClient, actor: AuthUser) {
  requireHr(actor, "hr.read");
  if (!await databaseReady(db, "hr")) return [];
  const assets = await db.asset.findMany({
    orderBy: { tag: "asc" }, take: 500,
    include: { assignments: { where: { returnedAt: null }, select: { issuedAt: true, employee: { select: { id: true, fullName: true } } } } },
  });
  return assets.map(({ assignments, ...asset }) => ({
    ...asset,
    status: asset.retiredAt ? "RETIRED" as const : assignments.length ? "ISSUED" as const : "AVAILABLE" as const,
    holder: assignments[0] ? { ...assignments[0].employee, since: assignments[0].issuedAt } : null,
  }));
}

export async function createAsset(db: PrismaClient, actor: AuthUser, input: AssetInput) {
  requireHr(actor, "hr.write");
  try {
    return await db.$transaction(async (tx) => {
      const created = await tx.asset.create({ data: input, select: { id: true } });
      await audit(tx, { actorId: actor.id, action: "asset.create", entity: "Asset", entityId: created.id, meta: { tag: input.tag } });
      return created;
    });
  } catch (error) {
    if (isDuplicate(error)) throw conflict("Another asset already has that tag");
    throw error;
  }
}

export async function updateAsset(db: PrismaClient, actor: AuthUser, id: string, input: Partial<AssetInput> & { retired?: boolean }) {
  requireHr(actor, "hr.write");
  const { retired, ...fields } = input;
  try {
    await db.$transaction(async (tx) => {
      await lockAsset(tx, id);
      if (retired && await tx.assetAssignment.count({ where: { assetId: id, returnedAt: null } })) throw conflict("Record its return before retiring it");
      await tx.asset.update({ where: { id }, data: { ...fields, ...(retired === undefined ? {} : { retiredAt: retired ? new Date() : null }) } });
      await audit(tx, { actorId: actor.id, action: "asset.update", entity: "Asset", entityId: id, meta: { fields: Object.keys(input) } });
    });
  } catch (error) {
    if (isDuplicate(error)) throw conflict("Another asset already has that tag");
    throw error;
  }
}

/** Issuing and retiring take the same row lock, so one cannot slip past the other. */
async function lockAsset(tx: Prisma.TransactionClient, id: string) {
  const rows = await tx.$queryRaw<{ retiredAt: Date | null }[]>`SELECT "retiredAt" FROM "Asset" WHERE "id" = ${id}::uuid FOR UPDATE`;
  if (!rows[0]) throw notFound("Asset not found");
  return rows[0];
}

export async function issueAsset(db: PrismaClient, actor: AuthUser, assetId: string, input: { employeeId: string; note?: string | null }) {
  requireHr(actor, "hr.write");
  try {
    await db.$transaction(async (tx) => {
      const asset = await lockAsset(tx, assetId);
      if (asset.retiredAt) throw conflict("This asset has been retired");
      const employee = await tx.employee.findUnique({ where: { id: input.employeeId }, select: { status: true } });
      if (!employee) throw badRequest("That employee does not exist");
      if (employee.status === "TERMINATED") throw conflict("This employee has left");
      await tx.assetAssignment.create({ data: { assetId, employeeId: input.employeeId, note: input.note ?? null, issuedById: actor.id } });
      await audit(tx, { actorId: actor.id, action: "asset.issue", entity: "Asset", entityId: assetId, meta: { employeeId: input.employeeId } });
    });
  } catch (error) {
    if (isDuplicate(error)) throw conflict("Someone already has this asset");
    throw error;
  }
}

export async function returnAsset(db: PrismaClient, actor: AuthUser, assetId: string) {
  requireHr(actor, "hr.write");
  await db.$transaction(async (tx) => {
    const returned = await tx.assetAssignment.updateMany({ where: { assetId, returnedAt: null }, data: { returnedAt: new Date() } });
    if (returned.count !== 1) throw conflict("This asset is not issued to anyone");
    await audit(tx, { actorId: actor.id, action: "asset.return", entity: "Asset", entityId: assetId });
  });
}
