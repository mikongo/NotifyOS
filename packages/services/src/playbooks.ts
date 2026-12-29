// Customer life cycles: reusable playbooks, and the stage checklist each deal copies from one.
import { Prisma, type PrismaClient, type StageKind } from "@prisma/client";
import { audit } from "./audit";
import { documentAccessFilter, uploadDocument } from "./documents";
import { badRequest, conflict, forbidden, notFound } from "./errors";
import { rateFor } from "./ledger";
import { hasPermission, type AuthUser } from "./rbac";
import { databaseReady } from "./readiness";

type StageTemplate = { name: string; kind?: StageKind; needsFile?: boolean; fromClient: string[]; weSend: string[]; doneWhen: string };
type PlaybookTemplate = { name: string; description: string; depositPercent: number; companyCheckAbove?: string; searchFee?: string; stages: StageTemplate[] };

/** Written once, when there are no playbooks yet. After that they are edited in Sales → Playbooks. */
export const DEFAULT_PLAYBOOKS: PlaybookTemplate[] = [
  {
    name: "Large project", description: "A platform or system built for a client.", depositPercent: 50, companyCheckAbove: "1000000", searchFee: "1000",
    stages: [
      { name: "Enquiry", fromClient: ["Enquiry", "Blueprint or requirements", "Website"], weSend: ["Meeting summary"], doneWhen: "The need is confirmed" },
      { name: "Proposal", fromClient: ["Comments"], weSend: ["Proposal"], doneWhen: "Accepted in writing" },
      { name: "Company check", kind: "COMPANY_CHECK", needsFile: true, fromClient: ["Search fee", "Company registration number", "Director IDs or passports"], weSend: ["Invoice and receipt for the fee"], doneWhen: "The company exists and the CR12 directors match the IDs" },
      { name: "Agreement", needsFile: true, fromClient: ["Signature"], weSend: ["Service agreement", "Data processing agreement"], doneWhen: "Both are signed" },
      { name: "Payment before work", kind: "DEPOSIT_PAID", fromClient: ["Deposit"], weSend: ["Invoice", "Receipt"], doneWhen: "The deal is marked won and the payment is recorded" },
      { name: "Discovery", fromClient: ["Content", "Access", "Contacts"], weSend: ["Scope sign-off"], doneWhen: "The scope is signed off" },
      { name: "Delivery", fromClient: ["Approval of each workstream"], weSend: ["Demos"], doneWhen: "Every workstream is approved in writing" },
      { name: "Handover", kind: "FULLY_PAID", fromClient: ["Go-live approval", "Balance payment"], weSend: ["Guides", "Test report", "Source code", "Balance invoice"], doneWhen: "Accepted and paid in full" },
      { name: "Monthly services", fromClient: ["Which services they choose"], weSend: ["Monthly invoice in advance"], doneWhen: "Monthly billing is set up, or they declined" },
    ],
  },
  {
    name: "Sekani for universities", description: "An institutional pilot, then rollout.", depositPercent: 100,
    stages: [
      { name: "Introduction", fromClient: ["Institutional sponsor", "ICT contact"], weSend: ["Proposal", "Technical discovery enquiry"], doneWhen: "Both are sent" },
      { name: "Technical discovery", needsFile: true, fromClient: ["Completed enquiry", "Attachments"], weSend: ["Technical session", "Architecture summary"], doneWhen: "The technical lead signs it off" },
      { name: "Institutional review", fromClient: ["Technical, data protection, procurement and finance approvals"], weSend: ["Answers", "Bid documents if asked"], doneWhen: "Approved" },
      { name: "Agreement and purchase order", needsFile: true, fromClient: ["Signed agreement", "Purchase order (LPO)"], weSend: ["Invoice"], doneWhen: "Both are received" },
      { name: "Pilot", fromClient: ["Course materials", "Users"], weSend: ["Setup", "Training", "Support"], doneWhen: "Active use is complete" },
      { name: "Evaluation", needsFile: true, fromClient: ["Feedback"], weSend: ["Evaluation report"], doneWhen: "The university decides" },
      { name: "Rollout decision", fromClient: ["Decision"], weSend: ["New proposal"], doneWhen: "The next cycle is agreed or closed" },
    ],
  },
  {
    name: "Training", description: "A short training engagement.", depositPercent: 100,
    stages: [
      { name: "Booking", fromClient: ["Date", "Attendees"], weSend: ["Quotation"], doneWhen: "The date is confirmed" },
      { name: "Invoice and payment", kind: "DEPOSIT_PAID", fromClient: ["Payment"], weSend: ["Invoice", "Receipt"], doneWhen: "The deal is marked won and the payment is recorded" },
      { name: "Delivery", needsFile: true, fromClient: ["Attendance"], weSend: ["Training"], doneWhen: "Attendance is recorded" },
      { name: "Close", fromClient: ["Feedback"], weSend: ["Certificates", "Feedback form"], doneWhen: "Certificates are sent" },
    ],
  },
];

/** Roles that may open identity papers gathered for a company check. */
const IDENTITY_ROLES = ["SUPER_ADMIN", "FOUNDER_DIRECTOR"];

export function canManagePlaybooks(user: AuthUser) {
  // The deposit and company check are controls, so the people they constrain cannot loosen them alone.
  // By role, not by approvals.decide: two department roles together can hold that without being a director.
  return hasPermission(user, "sales.write") && user.roles.some((role) => role.name === "SUPER_ADMIN" || role.name === "FOUNDER_DIRECTOR");
}
function requireSales(user: AuthUser, permission: "sales.read" | "sales.write") {
  if (!hasPermission(user, permission)) throw forbidden();
}
function requireManage(user: AuthUser) {
  if (!canManagePlaybooks(user)) throw forbidden("Only a director can change playbooks or sign off a company check");
}

// ---- Playbooks -----------------------------------------------------------------------------------------------

export async function listPlaybooks(db: PrismaClient, user: AuthUser) {
  requireSales(user, "sales.read");
  if (!await databaseReady(db, "playbooks")) return [];
  if (await db.playbook.count() === 0) await createDefaults(db);
  return db.playbook.findMany({ orderBy: { name: "asc" }, include: { stages: { orderBy: { position: "asc" } } } });
}

async function createDefaults(db: PrismaClient) {
  try {
    await db.$transaction(DEFAULT_PLAYBOOKS.map(({ stages, ...playbook }) => db.playbook.create({
      data: { ...playbook, stages: { create: stages.map((stage, position) => ({ ...stage, position })) } },
    })));
  } catch (error) {
    // Two first visits at once: the other one wrote them.
    if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) throw error;
  }
}

export type PlaybookInput = { name: string; description?: string | null; depositPercent: number; companyCheckAbove?: string | null; searchFee?: string | null; active?: boolean };

async function uniqueName<T>(save: () => Promise<T>) {
  try {
    return await save();
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw conflict("A playbook with that name already exists");
    throw error;
  }
}

export async function createPlaybook(db: PrismaClient, actor: AuthUser, input: PlaybookInput) {
  requireManage(actor);
  return uniqueName(() => db.$transaction(async (tx) => {
    const created = await tx.playbook.create({ data: input });
    await audit(tx, { actorId: actor.id, action: "playbook.create", entity: "Playbook", entityId: created.id });
    return created;
  }));
}

export async function updatePlaybook(db: PrismaClient, actor: AuthUser, id: string, input: Partial<PlaybookInput>) {
  requireManage(actor);
  if (!await db.playbook.findUnique({ where: { id }, select: { id: true } })) throw notFound("Playbook not found");
  await uniqueName(() => db.$transaction(async (tx) => {
    await tx.playbook.update({ where: { id }, data: input });
    await audit(tx, { actorId: actor.id, action: "playbook.update", entity: "Playbook", entityId: id, meta: { ...input } });
  }));
}

export type StageInput = { name: string; kind: StageKind; fromClient: string[]; weSend: string[]; doneWhen: string; needsFile: boolean };

export async function addPlaybookStage(db: PrismaClient, actor: AuthUser, playbookId: string, input: StageInput) {
  requireManage(actor);
  if (!await db.playbook.findUnique({ where: { id: playbookId }, select: { id: true } })) throw notFound("Playbook not found");
  return db.$transaction(async (tx) => {
    const last = await tx.playbookStage.aggregate({ where: { playbookId }, _max: { position: true } });
    const created = await tx.playbookStage.create({ data: { ...input, playbookId, position: (last._max.position ?? -1) + 1 } });
    await audit(tx, { actorId: actor.id, action: "playbook.stage_add", entity: "Playbook", entityId: playbookId, meta: { name: input.name } });
    return created;
  });
}

export async function updatePlaybookStage(db: PrismaClient, actor: AuthUser, id: string, input: Partial<StageInput> & { move?: "up" | "down" }) {
  requireManage(actor);
  const stage = await db.playbookStage.findUnique({ where: { id } });
  if (!stage) throw notFound("Stage not found");
  const { move, ...fields } = input;
  await db.$transaction(async (tx) => {
    if (Object.keys(fields).length > 0) await tx.playbookStage.update({ where: { id }, data: fields });
    if (move) {
      const other = await tx.playbookStage.findFirst({
        where: { playbookId: stage.playbookId, position: move === "up" ? { lt: stage.position } : { gt: stage.position } },
        orderBy: { position: move === "up" ? "desc" : "asc" },
      });
      if (other) {
        await tx.playbookStage.update({ where: { id }, data: { position: other.position } });
        await tx.playbookStage.update({ where: { id: other.id }, data: { position: stage.position } });
      }
    }
    await audit(tx, { actorId: actor.id, action: "playbook.stage_update", entity: "Playbook", entityId: stage.playbookId, meta: { name: stage.name } });
  });
}

export async function removePlaybookStage(db: PrismaClient, actor: AuthUser, id: string) {
  requireManage(actor);
  const stage = await db.playbookStage.findUnique({ where: { id } });
  if (!stage) throw notFound("Stage not found");
  await db.$transaction(async (tx) => {
    await tx.playbookStage.delete({ where: { id } });
    await audit(tx, { actorId: actor.id, action: "playbook.stage_remove", entity: "Playbook", entityId: stage.playbookId, meta: { name: stage.name } });
  });
}

// ---- A deal's checklist ----------------------------------------------------------------------------------------

type Reader = Pick<PrismaClient, "opportunity" | "exchangeRate">;

/** The company check applies above a value in KES before tax. It is worked out each time, because deals change. */
async function companyCheckApplies(db: Reader, opportunityId: string, above: Prisma.Decimal | null) {
  if (!above) return false;
  const deal = await db.opportunity.findUniqueOrThrow({
    where: { id: opportunityId },
    select: { value: true, currency: true, quotations: { where: { status: "ACCEPTED" }, select: { subtotal: true, currency: true }, take: 1 } },
  });
  const quoted = deal.quotations[0];
  const amount = quoted?.subtotal ?? deal.value;
  try {
    const rate = await rateFor(db as PrismaClient, quoted?.currency ?? deal.currency, new Date());
    return new Prisma.Decimal(rate.toString()).mul(amount).gt(above);
  } catch {
    // With no exchange rate the value is unknown, so the check stays.
    return true;
  }
}

export async function dealChecklist(db: PrismaClient, user: AuthUser, opportunityId: string) {
  requireSales(user, "sales.read");
  if (!await databaseReady(db, "playbooks")) return null;
  const run = await db.dealPlaybook.findUnique({
    where: { opportunityId },
    include: { stages: { orderBy: { position: "asc" }, include: { completedBy: { select: { name: true, email: true } }, files: true } } },
  });
  if (!run) return null;
  const applies = await companyCheckApplies(db, opportunityId, run.companyCheckAbove);
  const ids = run.stages.flatMap((stage) => stage.files.map((file) => file.documentId));
  const visible = ids.length ? await db.document.findMany({ where: { AND: [documentAccessFilter(user), { id: { in: ids } }] }, select: { id: true, title: true } }) : [];
  const titles = new Map(visible.map((document) => [document.id, document.title]));
  let waiting = false;
  return {
    id: run.id, name: run.name, depositPercent: run.depositPercent, searchFee: run.searchFee?.toFixed(2) ?? null,
    stages: run.stages.map((stage) => {
      const needed = stage.kind !== "COMPANY_CHECK" || applies;
      const state = stage.completedAt ? "DONE" as const : !needed ? "NOT_NEEDED" as const : waiting ? "LOCKED" as const : "CURRENT" as const;
      if (state === "CURRENT") waiting = true;
      const files = stage.files.filter((file) => titles.has(file.documentId)).map((file) => ({ id: file.documentId, title: titles.get(file.documentId)! }));
      return {
        id: stage.id, name: stage.name, kind: stage.kind, fromClient: stage.fromClient, weSend: stage.weSend, doneWhen: stage.doneWhen, needsFile: stage.needsFile,
        state, note: stage.note, reference: stage.reference, feeReference: stage.feeReference, completedAt: stage.completedAt,
        completedBy: stage.completedBy ? stage.completedBy.name ?? stage.completedBy.email : null,
        files, hiddenFiles: stage.files.length - files.length,
      };
    }),
  };
}

export async function startDealPlaybook(db: PrismaClient, actor: AuthUser, opportunityId: string, playbookId: string) {
  requireSales(actor, "sales.write");
  const [deal, playbook] = await Promise.all([
    db.opportunity.findUnique({ where: { id: opportunityId }, select: { stage: true } }),
    db.playbook.findUnique({ where: { id: playbookId }, include: { stages: { orderBy: { position: "asc" } } } }),
  ]);
  if (!deal) throw notFound("Opportunity not found");
  if (deal.stage === "LOST") throw conflict("This deal was lost");
  if (!playbook?.active) throw badRequest("Choose an active playbook");
  if (playbook.stages.length === 0) throw badRequest("That playbook has no stages yet");
  try {
    return await db.$transaction(async (tx) => {
      const run = await tx.dealPlaybook.create({
        data: {
          opportunityId, playbookId, name: playbook.name, depositPercent: playbook.depositPercent, companyCheckAbove: playbook.companyCheckAbove, searchFee: playbook.searchFee, startedById: actor.id,
          stages: {
            create: playbook.stages.map((stage, position) => ({
              position, name: stage.name, kind: stage.kind, fromClient: stage.fromClient, weSend: stage.weSend, doneWhen: stage.doneWhen, needsFile: stage.needsFile,
            })),
          },
        },
      });
      await audit(tx, { actorId: actor.id, action: "deal_playbook.start", entity: "Opportunity", entityId: opportunityId, meta: { playbook: playbook.name } });
      return run;
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw conflict("This deal already has a checklist");
    throw error;
  }
}

/** For a playbook chosen by mistake. Once anything is recorded, the checklist is part of the deal's history. */
export async function removeDealPlaybook(db: PrismaClient, actor: AuthUser, opportunityId: string) {
  requireSales(actor, "sales.write");
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "DealPlaybook" WHERE "opportunityId" = ${opportunityId}::uuid FOR UPDATE`;
    const run = await tx.dealPlaybook.findUnique({ where: { opportunityId }, include: { stages: { include: { _count: { select: { files: true } } } } } });
    if (!run) throw notFound("This deal has no checklist");
    if (run.stages.some((stage) => stage.completedAt || stage._count.files > 0)) throw conflict("This checklist already has completed stages or files");
    await tx.dealPlaybook.delete({ where: { id: run.id } });
    await audit(tx, { actorId: actor.id, action: "deal_playbook.remove", entity: "Opportunity", entityId: opportunityId, meta: { playbook: run.name } });
  });
}

/** Locks the checklist, so two people cannot complete and reopen around each other. */
async function lockedStage(tx: Prisma.TransactionClient, id: string) {
  const found = await tx.dealStage.findUnique({ where: { id }, select: { dealPlaybookId: true } });
  if (!found) throw notFound("Stage not found");
  await tx.$queryRaw`SELECT "id" FROM "DealPlaybook" WHERE "id" = ${found.dealPlaybookId}::uuid FOR UPDATE`;
  const stage = await tx.dealStage.findUniqueOrThrow({
    where: { id },
    include: { _count: { select: { files: true } }, dealPlaybook: { include: { opportunity: { select: { id: true, stage: true } }, stages: true } } },
  });
  if (stage.dealPlaybook.opportunity.stage === "LOST") throw conflict("This deal was lost");
  return stage;
}

async function assertPaid(tx: Prisma.TransactionClient, opportunityId: string, percent: number) {
  const invoice = await tx.invoice.findUnique({ where: { opportunityId }, include: { payments: { where: { reversedAt: null } } } });
  if (!invoice || ["DRAFT", "PENDING_APPROVAL", "VOID"].includes(invoice.status)) throw conflict("Mark the deal as won and have its invoice approved first");
  const paid = invoice.payments.reduce((sum, payment) => sum.plus(payment.amount), new Prisma.Decimal(0));
  if (paid.lt(invoice.total.mul(percent).div(100))) throw conflict(`Record a payment of at least ${percent}% of invoice ${invoice.number} in Finance first`);
}

export type CompleteInput = { note?: string | null; reference?: string | null; feeReference?: string | null; directorsMatch?: boolean };

export async function completeStage(db: PrismaClient, actor: AuthUser, id: string, input: CompleteInput = {}) {
  requireSales(actor, "sales.write");
  await db.$transaction(async (tx) => {
    const stage = await lockedStage(tx, id);
    const run = stage.dealPlaybook;
    if (stage.completedAt) throw conflict("This stage is already complete");
    const applies = await companyCheckApplies(tx, run.opportunityId, run.companyCheckAbove);
    const needed = (other: { kind: StageKind }) => other.kind !== "COMPANY_CHECK" || applies;
    if (!needed(stage)) throw conflict("This deal is not large enough to need a company check");
    const earlier = run.stages.filter((other) => other.position < stage.position && !other.completedAt && needed(other)).sort((a, b) => a.position - b.position)[0];
    if (earlier) throw conflict(`Complete "${earlier.name}" first`);
    if (stage.needsFile && stage._count.files === 0) throw conflict("Attach the file for this stage first");
    if (stage.kind === "COMPANY_CHECK") {
      requireManage(actor);
      if (!input.reference?.trim()) throw badRequest("Enter the company's registration number");
      if (run.searchFee?.gt(0) && !input.feeReference?.trim()) throw badRequest("Enter the reference of the search fee payment");
      if (!input.directorsMatch) throw conflict("The directors on the CR12 must match the IDs before this can be signed off");
    }
    if (stage.kind === "DEPOSIT_PAID") await assertPaid(tx, run.opportunityId, run.depositPercent);
    if (stage.kind === "FULLY_PAID") await assertPaid(tx, run.opportunityId, 100);
    await tx.dealStage.update({
      where: { id },
      data: { completedAt: new Date(), completedById: actor.id, note: input.note?.trim() || null, reference: input.reference?.trim() || null, feeReference: input.feeReference?.trim() || null },
    });
    await audit(tx, { actorId: actor.id, action: "deal_stage.complete", entity: "Opportunity", entityId: run.opportunityId, meta: { stage: stage.name } });
  });
}

export async function reopenStage(db: PrismaClient, actor: AuthUser, id: string) {
  requireSales(actor, "sales.write");
  await db.$transaction(async (tx) => {
    const stage = await lockedStage(tx, id);
    if (!stage.completedAt) throw conflict("This stage is not complete");
    if (stage.kind === "COMPANY_CHECK") requireManage(actor);
    const later = stage.dealPlaybook.stages.find((other) => other.position > stage.position && other.completedAt);
    if (later) throw conflict(`Reopen "${later.name}" first`);
    await tx.dealStage.update({ where: { id }, data: { completedAt: null, completedById: null } });
    await audit(tx, { actorId: actor.id, action: "deal_stage.reopen", entity: "Opportunity", entityId: stage.dealPlaybook.opportunityId, meta: { stage: stage.name } });
  });
}

/** Stores the file in Documents, so its access rules apply, and records it against the stage. */
export async function uploadStageFile(db: PrismaClient, actor: AuthUser, stageId: string, input: { filename: string; bytes: Uint8Array; title?: string | null }) {
  requireSales(actor, "sales.write");
  const stage = await db.dealStage.findUnique({
    where: { id: stageId },
    include: { dealPlaybook: { include: { opportunity: { select: { stage: true, organisation: { select: { name: true } } } } } } },
  });
  if (!stage) throw notFound("Stage not found");
  if (stage.dealPlaybook.opportunity.stage === "LOST") throw conflict("This deal was lost");
  const identity = stage.kind === "COMPANY_CHECK";
  const roles = identity ? await db.role.findMany({ where: { name: { in: IDENTITY_ROLES } }, select: { id: true } }) : [];
  const document = await uploadDocument(db, actor, {
    filename: input.filename, bytes: input.bytes,
    title: input.title?.trim() || `${stage.dealPlaybook.opportunity.organisation.name} - ${stage.name} - ${input.filename}`,
    category: "Client", visibility: identity ? "ROLES" : "INTERNAL", roleIds: roles.map((role) => role.id), confidential: identity,
  });
  await db.$transaction(async (tx) => {
    await tx.dealStageFile.create({ data: { stageId, documentId: document.id } });
    await audit(tx, { actorId: actor.id, action: "deal_stage.file", entity: "Opportunity", entityId: stage.dealPlaybook.opportunityId, meta: { stage: stage.name, documentId: document.id } });
  });
  return { documentId: document.id };
}
