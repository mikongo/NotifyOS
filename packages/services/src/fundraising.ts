import type { FundingEligibility, FundingKind, FundingReadiness, FundingStatus, FundingVerdict, Prisma, PrismaClient } from "@prisma/client";
import { requestApproval } from "./approvals";
import { audit, type Db } from "./audit";
import { badRequest, conflict, forbidden, notFound } from "./errors";
import { FUNDING_SUBMIT } from "./fundraising-approval";
import { notify } from "./notifications";
import type { AuthUser } from "./rbac";

/**
 * Grants, competitions, events and calls, from first sight to result. Agents read, analyse, plan, draft and review.
 * Only a person chooses what to pursue, approves a version and records that it was sent. Nothing here sends anything.
 */

/** Stages in which work may be written: a person has chosen to pursue it and it has not been sent. */
const WORKABLE: FundingStatus[] = ["PURSUING", "PREPARING", "IN_REVIEW", "WAITING_APPROVAL", "APPROVED"];
export const OPEN_STATUSES: FundingStatus[] = ["NEW", ...WORKABLE, "SUBMITTED"];
const PROFILE_KEY = "fundraising.profile";
const EVIDENCE_KEY = "fundraising.evidence";

// ---- Dates (curriculum section 9.1) ----------------------------------------------------------------------------

const DAY = 86_400_000;
/** The calendar day in Nairobi, as midnight UTC. */
export const nairobiDay = (value: Date) => new Date(`${new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi" }).format(value)}T00:00:00.000Z`);

function workingDaysBefore(day: Date, count: number) {
  let result = day;
  for (let left = count; left > 0;) {
    result = new Date(result.getTime() - DAY);
    if (result.getUTCDay() % 6 !== 0) left--;
  }
  return result;
}

/** Internal deadline by size, then count back whole weeks of the owner's real time, with a quarter added for surprises. */
export function planDates(deadline: Date, estimatedHours: number, hoursPerWeek: number) {
  const internalDeadline = workingDaysBefore(nairobiDay(deadline), estimatedHours <= 4 ? 2 : estimatedHours <= 15 ? 3 : 5);
  const weeks = Math.ceil((estimatedHours * 1.25) / hoursPerWeek);
  return { internalDeadline, startBy: new Date(internalDeadline.getTime() - weeks * 7 * DAY) };
}

// ---- Reads -----------------------------------------------------------------------------------------------------

const SUMMARY = {
  id: true, name: true, kind: true, organiser: true, officialLink: true, region: true, deadline: true, internalDeadline: true, startBy: true, status: true,
  eligibility: true, alignmentScore: true, readiness: true, ownerId: true, owner: { select: { name: true, email: true } },
} satisfies Prisma.FundingOpportunitySelect;

const rank = { STRONG: 0, POSSIBLE: 1, NOT_YET: 2 } as const;
const time = (value: Date | null) => value?.getTime() ?? Number.MAX_SAFE_INTEGER;

/** Latest start date first, then alignment, then readiness. */
export async function listFunding(db: PrismaClient, input: { status?: FundingStatus; openOnly?: boolean } = {}) {
  const rows = await db.fundingOpportunity.findMany({ where: { status: input.status ?? (input.openOnly ? { in: OPEN_STATUSES } : undefined) }, select: SUMMARY, take: 500 });
  return rows.sort((a, b) => time(a.startBy ?? a.deadline) - time(b.startBy ?? b.deadline) || (b.alignmentScore ?? -1) - (a.alignmentScore ?? -1) || (a.readiness ? rank[a.readiness] : 3) - (b.readiness ? rank[b.readiness] : 3));
}

export async function getFunding(db: PrismaClient, id: string) {
  const found = await db.fundingOpportunity.findUnique({ where: { id }, include: { owner: { select: { name: true, email: true } }, drafts: { orderBy: { version: "desc" } } } });
  if (!found) throw notFound("That opportunity does not exist");
  return found;
}

/** Who may own an application: they are the one who approves it. */
export async function listFundingOwners(db: PrismaClient) {
  return db.user.findMany({
    where: { status: "ACTIVE", email: { not: { endsWith: ".invalid" } }, roles: { some: { role: { permissions: { some: { permission: { key: { in: ["*", "fundraising.approve"] } } } } } } } },
    select: { id: true, name: true, email: true }, orderBy: { name: "asc" },
  });
}

export async function fundingProfile(db: PrismaClient) {
  const rows = await db.companySetting.findMany({ where: { key: { in: [PROFILE_KEY, EVIDENCE_KEY] } } });
  const value = (key: string) => rows.find((r) => r.key === key)?.value ?? "";
  return { profile: value(PROFILE_KEY), evidence: value(EVIDENCE_KEY) };
}

/** The facts agents may use. Only people write them. */
export async function saveFundingProfile(db: PrismaClient, actor: AuthUser, input: { profile: string; evidence: string }) {
  await db.$transaction(async (tx) => {
    for (const [key, value] of [[PROFILE_KEY, input.profile], [EVIDENCE_KEY, input.evidence]]) {
      await tx.companySetting.upsert({ where: { key }, update: { value }, create: { key, value } });
    }
    await audit(tx, { actorId: actor.id, action: "funding.profile_update", entity: "CompanySetting", entityId: PROFILE_KEY });
  });
}

// ---- Writes shared by people and agents ------------------------------------------------------------------------

export type OpportunityInput = {
  name: string; kind: FundingKind; organiser: string; officialLink: string; region?: string | null; place?: string | null;
  deadline?: Date | null; deadlineCheckedOn?: Date | null; benefits?: string | null; cost?: string | null; matches?: string | null;
  alignmentScore?: number | null;
};

const record = (db: Db, actor: AuthUser, action: string, id: string, agent?: string) =>
  audit(db, { actorId: actor.id, action: `funding.${action}`, entity: "FundingOpportunity", entityId: id, meta: agent ? { agent } : undefined });

function assertLink(link: string) {
  if (!/^https?:\/\//i.test(link)) throw badRequest("The official link must start with http:// or https://");
}

/** One record per opportunity: the same link, or the same organiser and name, updates what is there. */
export async function saveOpportunity(db: PrismaClient, actor: AuthUser, input: OpportunityInput, agent?: string) {
  assertLink(input.officialLink);
  return db.$transaction(async (tx) => {
    const existing = await tx.fundingOpportunity.findFirst({
      where: { OR: [{ officialLink: input.officialLink }, { organiser: { equals: input.organiser, mode: "insensitive" }, name: { equals: input.name, mode: "insensitive" } }] },
      select: { id: true },
    });
    const saved = existing
      ? await tx.fundingOpportunity.update({ where: { id: existing.id }, data: input })
      : await tx.fundingOpportunity.create({ data: { ...input, createdById: actor.id } });
    await record(tx, actor, existing ? "update" : "create", saved.id, agent);
    return { id: saved.id, name: saved.name, status: saved.status, alreadyKnown: !!existing };
  });
}

async function workable(db: Db, id: string) {
  const found = await db.fundingOpportunity.findUnique({ where: { id } });
  if (!found) throw notFound("That opportunity does not exist");
  if (!WORKABLE.includes(found.status)) throw conflict("A person has to choose to pursue this first, and it must not have been sent");
  return found;
}

export async function saveAnalysis(db: PrismaClient, actor: AuthUser, id: string, input: { breakdown: string; eligibility: FundingEligibility; readiness?: FundingReadiness | null; alignmentScore?: number | null }, agent?: string) {
  await db.$transaction(async (tx) => {
    const { count } = await tx.fundingOpportunity.updateMany({ where: { id, status: { in: OPEN_STATUSES } }, data: input });
    if (count !== 1) throw notFound("That opportunity is not open");
    await record(tx, actor, "analyse", id, agent);
  });
  return { saved: true };
}

export async function saveFormula(db: PrismaClient, actor: AuthUser, id: string, formula: string, agent?: string) {
  await db.$transaction(async (tx) => {
    await workable(tx, id);
    await tx.fundingOpportunity.update({ where: { id }, data: { formula } });
    await record(tx, actor, "formula", id, agent);
  });
  return { saved: true };
}

/** An approval belongs to one version, so a new one withdraws the question and the answer. */
async function voidApproval(tx: Prisma.TransactionClient, id: string) {
  await tx.approvalRequest.updateMany({ where: { action: FUNDING_SUBMIT, entityId: id, status: "PENDING" }, data: { status: "REJECTED", decisionNote: "Withdrawn: a newer draft was saved", decidedAt: new Date() } });
}

export async function saveDraft(db: PrismaClient, actor: AuthUser, id: string, text: string, agent?: string) {
  return db.$transaction(async (tx) => {
    const opportunity = await workable(tx, id);
    const last = await tx.fundingDraft.findFirst({ where: { opportunityId: id }, orderBy: { version: "desc" }, select: { version: true } });
    const version = (last?.version ?? 0) + 1;
    await tx.fundingDraft.create({ data: { opportunityId: id, version, text } });
    await voidApproval(tx, opportunity.id);
    await tx.fundingOpportunity.update({ where: { id }, data: { status: "PREPARING" } });
    await record(tx, actor, "draft", id, agent);
    return { version };
  });
}

export async function saveReview(db: PrismaClient, actor: AuthUser, id: string, input: { version: number; review: string; verdict: FundingVerdict }, agent?: string) {
  await db.$transaction(async (tx) => {
    const opportunity = await workable(tx, id);
    const last = await tx.fundingDraft.findFirst({ where: { opportunityId: id }, orderBy: { version: "desc" } });
    if (!last || last.version !== input.version) throw conflict("Review the newest version");
    if (opportunity.status === "WAITING_APPROVAL" || opportunity.status === "APPROVED") throw conflict("This version is already with its owner");
    await tx.fundingDraft.update({ where: { id: last.id }, data: { review: input.review, verdict: input.verdict } });
    await tx.fundingOpportunity.update({ where: { id }, data: { status: "IN_REVIEW" } });
    await record(tx, actor, "review", id, agent);
  });
  return { saved: true };
}

async function writeDates(tx: Prisma.TransactionClient, actor: AuthUser, id: string) {
  const o = await tx.fundingOpportunity.findUniqueOrThrow({ where: { id } });
  if (!o.deadline || !o.estimatedHours || !o.hoursPerWeek) return null;
  const dates = planDates(o.deadline, o.estimatedHours, o.hoursPerWeek);
  await tx.fundingOpportunity.update({ where: { id }, data: dates });
  // Our own two calendar entries are replaced, never anyone else's.
  const marker = `funding:${id}`;
  await tx.calendarEvent.deleteMany({ where: { notes: marker } });
  for (const [title, at] of [[`Internal deadline: ${o.name}`, dates.internalDeadline], [`Closes: ${o.name}`, nairobiDay(o.deadline)]] as const) {
    const startsAt = new Date(at.getTime() + 6 * 3_600_000);
    await tx.calendarEvent.create({ data: { title, startsAt, endsAt: new Date(startsAt.getTime() + 3_600_000), notes: marker, shared: true, createdById: actor.id } });
  }
  return dates;
}

export async function setPlan(db: PrismaClient, actor: AuthUser, id: string, input: { estimatedHours: number; hoursPerWeek?: number }, agent?: string) {
  return db.$transaction(async (tx) => {
    const o = await workable(tx, id);
    await tx.fundingOpportunity.update({ where: { id }, data: { estimatedHours: input.estimatedHours, hoursPerWeek: input.hoursPerWeek ?? o.hoursPerWeek ?? 8 } });
    const dates = await writeDates(tx, actor, id);
    await record(tx, actor, "plan", id, agent);
    return dates ?? { note: "No confirmed deadline yet, so no dates were set" };
  });
}

export async function requestFundingApproval(db: PrismaClient, actor: AuthUser, id: string, agent?: string) {
  return db.$transaction(async (tx) => {
    const o = await workable(tx, id);
    const last = await tx.fundingDraft.findFirst({ where: { opportunityId: id }, orderBy: { version: "desc" } });
    if (!last || !last.verdict || last.verdict === "NOT_READY") throw conflict("The newest draft needs a review that says it is ready");
    if (!o.ownerId) throw conflict("This application has no owner");
    if (o.status === "APPROVED") throw conflict("This version is already approved");
    const summary = `Submit "${o.name}" to ${o.organiser}: draft version ${last.version}`;
    await requestApproval(tx, { action: FUNDING_SUBMIT, entityType: "FundingOpportunity", entityId: id, requestedBy: actor.id, summary, payload: { version: last.version } });
    await tx.fundingOpportunity.update({ where: { id }, data: { status: "WAITING_APPROVAL" } });
    await record(tx, actor, "request_approval", id, agent);
    return { status: "awaiting_approval", version: last.version };
  });
}

// ---- Decisions, for people only --------------------------------------------------------------------------------

async function assertOwnerAllowed(db: PrismaClient, ownerId: string) {
  if (!(await listFundingOwners(db)).some((o) => o.id === ownerId)) throw badRequest("That person cannot own an application");
}

export async function pursue(db: PrismaClient, actor: AuthUser, id: string, input: { ownerId: string; estimatedHours?: number; hoursPerWeek?: number }) {
  await assertOwnerAllowed(db, input.ownerId);
  await db.$transaction(async (tx) => {
    const o = await tx.fundingOpportunity.findUnique({ where: { id } });
    if (!o) throw notFound("That opportunity does not exist");
    if (o.status !== "NEW" && o.status !== "PASSED") throw conflict("This is already being pursued");
    if (o.eligibility === "NOT_ELIGIBLE") throw conflict("We are not eligible, so this cannot be pursued");
    await tx.fundingOpportunity.update({ where: { id }, data: { status: "PURSUING", ownerId: input.ownerId, estimatedHours: input.estimatedHours ?? o.estimatedHours, hoursPerWeek: input.hoursPerWeek ?? 8 } });
    await writeDates(tx, actor, id);
    if (input.ownerId !== actor.id) await notify(tx, { userId: input.ownerId, title: "An application is yours", body: o.name, href: `/fundraising/${id}` });
    await record(tx, actor, "pursue", id);
  });
}

export async function pass(db: PrismaClient, actor: AuthUser, id: string) {
  await db.$transaction(async (tx) => {
    const { count } = await tx.fundingOpportunity.updateMany({ where: { id, status: { in: ["NEW", ...WORKABLE] } }, data: { status: "PASSED", transferToId: null } });
    if (count !== 1) throw conflict("This can no longer be dropped");
    await voidApproval(tx, id);
    await tx.calendarEvent.deleteMany({ where: { notes: `funding:${id}` } });
    await record(tx, actor, "pass", id);
  });
}

export async function offerTransfer(db: PrismaClient, actor: AuthUser, id: string, toId: string) {
  await assertOwnerAllowed(db, toId);
  await db.$transaction(async (tx) => {
    const o = await workable(tx, id);
    if (o.ownerId === toId) throw badRequest("They already own it");
    await tx.fundingOpportunity.update({ where: { id }, data: { transferToId: toId } });
    await notify(tx, { userId: toId, title: "An application is being handed to you", body: o.name, href: `/fundraising/${id}` });
    await record(tx, actor, "transfer_offer", id);
  });
}

/** Until the new person accepts, the current owner stays responsible. */
export async function answerTransfer(db: PrismaClient, actor: AuthUser, id: string, accept: boolean) {
  await db.$transaction(async (tx) => {
    const o = await workable(tx, id);
    if (o.transferToId !== actor.id) throw forbidden("This was not offered to you");
    // A pending question was for the old owner, so it is asked again.
    if (accept) await voidApproval(tx, id);
    await tx.fundingOpportunity.update({ where: { id }, data: { transferToId: null, ...(accept ? { ownerId: actor.id, status: o.status === "APPROVED" || o.status === "WAITING_APPROVAL" ? "IN_REVIEW" : o.status } : {}) } });
    if (o.ownerId) await notify(tx, { userId: o.ownerId, title: accept ? "Transfer accepted" : "Transfer declined", body: o.name, href: `/fundraising/${id}` });
    await record(tx, actor, accept ? "transfer_accept" : "transfer_decline", id);
  });
}

export async function markSubmitted(db: PrismaClient, actor: AuthUser, id: string, proof: string) {
  await db.$transaction(async (tx) => {
    const { count } = await tx.fundingOpportunity.updateMany({ where: { id, status: "APPROVED", ownerId: actor.id }, data: { status: "SUBMITTED", submissionProof: proof, submittedAt: new Date() } });
    if (count !== 1) throw conflict("Only the owner can record this, after approving the newest version");
    await record(tx, actor, "submitted", id);
  });
}

export async function recordResult(db: PrismaClient, actor: AuthUser, id: string, input: { won: boolean; note?: string }) {
  await db.$transaction(async (tx) => {
    const { count } = await tx.fundingOpportunity.updateMany({ where: { id, status: "SUBMITTED" }, data: { status: input.won ? "WON" : "NOT_SELECTED", resultNote: input.note ?? null } });
    if (count !== 1) throw conflict("A result can be recorded only after it was submitted");
    await record(tx, actor, "result", id);
  });
}
