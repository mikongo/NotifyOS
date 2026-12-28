import { Prisma, type FundingEligibility, type FundingKind, type FundingReadiness, type FundingStatus, type FundingVerdict, type PrismaClient } from "@prisma/client";
import { requestApproval } from "./approvals";
import { audit, type Db } from "./audit";
import { documentAccessFilter } from "./documents";
import { badRequest, conflict, forbidden, notFound } from "./errors";
import { FUNDING_SUBMIT } from "./fundraising-approval";
import { notify } from "./notifications";
import type { AuthUser } from "./rbac";
import { databaseReady, requireDatabase } from "./readiness";

/**
 * Grants, competitions, events and calls, from first sight to result. Agents read, analyse, plan, draft and review.
 * Only a person chooses what to pursue, approves a version and records that it was sent. Nothing here sends anything.
 */

/** Stages in which work may be written: a person has chosen to pursue it and it has not been sent. */
const WORKABLE: FundingStatus[] = ["PURSUING", "PREPARING", "IN_REVIEW", "WAITING_APPROVAL", "APPROVED"];
export const OPEN_STATUSES: FundingStatus[] = ["NEW", ...WORKABLE, "SUBMITTED"];
const PROFILE_KEY = "fundraising.profile";
const EVIDENCE_KEY = "fundraising.evidence";
const TARGETS_KEY = "fundraising.targets";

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
  eligibility: true, alignmentScore: true, readiness: true, currency: true, amountSought: true, amountAwarded: true, doItMyself: true, blockedBy: true, reviewOn: true, ownerId: true, owner: { select: { name: true, email: true } },
} satisfies Prisma.FundingOpportunitySelect;

const rank = { STRONG: 0, POSSIBLE: 1, NOT_YET: 2 } as const;
const time = (value: Date | null) => value?.getTime() ?? Number.MAX_SAFE_INTEGER;

/** Latest start date first, then alignment, then readiness. */
export async function listFunding(db: PrismaClient, input: { status?: FundingStatus; openOnly?: boolean } = {}) {
  if (!await databaseReady(db, "fundraising")) return [];
  const rows = await db.fundingOpportunity.findMany({ where: { status: input.status ?? (input.openOnly ? { in: OPEN_STATUSES } : undefined) }, select: SUMMARY, take: 500 });
  return rows.sort((a, b) => time(a.startBy ?? a.deadline) - time(b.startBy ?? b.deadline) || (b.alignmentScore ?? -1) - (a.alignmentScore ?? -1) || (a.readiness ? rank[a.readiness] : 3) - (b.readiness ? rank[b.readiness] : 3));
}

export async function getFunding(db: PrismaClient, id: string) {
  await requireDatabase(db, "fundraising");
  const found = await db.fundingOpportunity.findUnique({ where: { id }, include: { owner: { select: { name: true, email: true } }, drafts: { orderBy: { version: "desc" } } } });
  if (!found) throw notFound("That opportunity does not exist");
  return found;
}

/** Who may own an application: they are the one who approves it. */
export async function listFundingOwners(db: Db) {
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
  alignmentScore?: number | null; amountSought?: string | null; currency?: string | null;
};

const record = (db: Db, actor: AuthUser, action: string, id: string, agent?: string) =>
  audit(db, { actorId: actor.id, action: `funding.${action}`, entity: "FundingOpportunity", entityId: id, meta: agent ? { agent } : undefined });

/** An amount means nothing without its currency. */
function assertCurrency(amount: unknown, currency: unknown) {
  if (amount && !currency) throw badRequest("Say which currency the amount is in");
}

function assertLink(link: string) {
  if (!/^https?:\/\//i.test(link)) throw badRequest("The official link must start with http:// or https://");
}

/** One record per opportunity: the same link, or the same organiser and name, updates what is there. */
export async function saveOpportunity(db: PrismaClient, actor: AuthUser, input: OpportunityInput, agent?: string) {
  assertLink(input.officialLink);
  assertCurrency(input.amountSought, input.currency);
  return db.$transaction(async (tx) => {
    const existing = await tx.fundingOpportunity.findFirst({
      where: { OR: [{ officialLink: input.officialLink }, { organiser: { equals: input.organiser, mode: "insensitive" }, name: { equals: input.name, mode: "insensitive" } }] },
      select: { id: true },
    });
    const saved = existing
      ? await tx.fundingOpportunity.update({ where: { id: existing.id }, data: input })
      : await tx.fundingOpportunity.create({ data: { ...input, createdById: actor.id } });
    await record(tx, actor, existing ? "update" : "create", saved.id, agent);
    if (!existing && (input.alignmentScore ?? 0) >= 75) {
      for (const owner of await listFundingOwners(tx)) await notify(tx, { userId: owner.id, title: "A strong match to decide on", body: `${saved.name}: fit ${input.alignmentScore} out of 100`, href: `/fundraising/${saved.id}` });
    }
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

/** `reader` is the person the draft is written for: only documents they may read, and agents may use, are recorded. */
export async function saveDraft(db: PrismaClient, actor: AuthUser, id: string, text: string, agent?: string, documents?: { reader: AuthUser; ids: string[] }) {
  return db.$transaction(async (tx) => {
    const opportunity = await workable(tx, id);
    const used = documents?.ids.length
      ? await tx.document.findMany({ where: { id: { in: documents.ids }, ...documentAccessFilter(documents.reader), approvedForAi: true, isHr: false }, select: { id: true } })
      : [];
    const last = await tx.fundingDraft.findFirst({ where: { opportunityId: id }, orderBy: { version: "desc" }, select: { version: true } });
    const version = (last?.version ?? 0) + 1;
    await tx.fundingDraft.create({ data: { opportunityId: id, version, text, documentIds: used.map((d) => d.id) } });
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

/** True when a document the draft was written from has a newer version than the draft. */
export async function documentsChanged(db: Db, draft: { documentIds: string[]; createdAt: Date }) {
  if (!draft.documentIds.length) return false;
  return (await db.documentVersion.count({ where: { documentId: { in: draft.documentIds }, createdAt: { gt: draft.createdAt } } })) > 0;
}

/** The documents behind a draft, with their dates, as far as this viewer may see them. */
export async function draftDocuments(db: PrismaClient, viewer: AuthUser, documentIds: string[]) {
  if (!documentIds.length) return [];
  return db.document.findMany({ where: { id: { in: documentIds }, ...documentAccessFilter(viewer) }, select: { id: true, title: true, currentVersion: { select: { createdAt: true } } } });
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
    if (o.blockedBy) throw conflict(`This is waiting on: ${o.blockedBy}`);
    if (await documentsChanged(tx, last)) throw conflict("A document used in this draft has changed. Save and review a new draft first");
    const used = last.documentIds.length;
    const summary = `Submit "${o.name}" to ${o.organiser}: draft version ${last.version}${used ? `, written from ${used} company ${used === 1 ? "document" : "documents"}` : ""}${o.doItMyself ? `. Only you can: ${o.doItMyself}` : ""}`;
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

export async function pursue(db: PrismaClient, actor: AuthUser, id: string, input: { ownerId: string; estimatedHours?: number; hoursPerWeek?: number; amountSought?: string; currency?: string }) {
  assertCurrency(input.amountSought, input.currency);
  await assertOwnerAllowed(db, input.ownerId);
  await db.$transaction(async (tx) => {
    const o = await tx.fundingOpportunity.findUnique({ where: { id } });
    if (!o) throw notFound("That opportunity does not exist");
    if (o.status !== "NEW" && o.status !== "PASSED") throw conflict("This is already being pursued");
    if (o.eligibility === "NOT_ELIGIBLE") throw conflict("We are not eligible, so this cannot be pursued");
    await tx.fundingOpportunity.update({ where: { id }, data: { status: "PURSUING", reviewOn: null, ownerId: input.ownerId, estimatedHours: input.estimatedHours ?? o.estimatedHours, hoursPerWeek: input.hoursPerWeek ?? 8, ...(input.amountSought ? { amountSought: input.amountSought, currency: input.currency } : {}) } });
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
    await tx.calendarEvent.deleteMany({ where: { notes: { in: [`funding:${id}`, `funding-work:${id}`] } } });
    await record(tx, actor, "pass", id);
  });
}

/** Not yet: it comes back on the chosen day. */
export async function decideLater(db: PrismaClient, actor: AuthUser, id: string, reviewOn: Date, now = new Date()) {
  if (reviewOn <= nairobiDay(now)) throw badRequest("Choose a day after today");
  await db.$transaction(async (tx) => {
    const { count } = await tx.fundingOpportunity.updateMany({ where: { id, status: "NEW" }, data: { reviewOn } });
    if (count !== 1) throw conflict("Only an opportunity you have not decided on can wait");
    await record(tx, actor, "later", id);
  });
}

/** What holds the work up, or what only the owner can do. A null clears it; leaving one out keeps it. */
export async function setBlockers(db: PrismaClient, actor: AuthUser, id: string, input: { doItMyself?: string | null; blockedBy?: string | null }, agent?: string) {
  await db.$transaction(async (tx) => {
    const o = await workable(tx, id);
    await tx.fundingOpportunity.update({ where: { id }, data: { doItMyself: input.doItMyself, blockedBy: input.blockedBy } });
    const news = input.blockedBy ?? input.doItMyself;
    if (news && o.ownerId && o.ownerId !== actor.id) await notify(tx, { userId: o.ownerId, title: input.blockedBy ? "An application is waiting on you" : "Part of an application only you can do", body: `${o.name}: ${news}`, href: `/fundraising/${id}` });
    await record(tx, actor, "blockers", id, agent);
  });
  return { saved: true };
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
    if (accept) await tx.calendarEvent.deleteMany({ where: { notes: `funding-work:${id}`, startsAt: { gt: new Date() } } });
    await tx.fundingOpportunity.update({ where: { id }, data: { transferToId: null, ...(accept ? { ownerId: actor.id, status: o.status === "APPROVED" || o.status === "WAITING_APPROVAL" ? "IN_REVIEW" : o.status } : {}) } });
    if (o.ownerId) await notify(tx, { userId: o.ownerId, title: accept ? "Transfer accepted" : "Transfer declined", body: o.name, href: `/fundraising/${id}` });
    await record(tx, actor, accept ? "transfer_accept" : "transfer_decline", id);
  });
}

export async function markSubmitted(db: PrismaClient, actor: AuthUser, id: string, proof: string) {
  await db.$transaction(async (tx) => {
    const { count } = await tx.fundingOpportunity.updateMany({ where: { id, status: "APPROVED", ownerId: actor.id }, data: { status: "SUBMITTED", submissionProof: proof, submittedAt: new Date() } });
    if (count !== 1) throw conflict("Only the owner can record this, after approving the newest version");
    await tx.calendarEvent.deleteMany({ where: { notes: `funding-work:${id}`, startsAt: { gt: new Date() } } });
    await record(tx, actor, "submitted", id);
  });
}

export async function recordResult(db: PrismaClient, actor: AuthUser, id: string, input: { won: boolean; note?: string; amountAwarded?: string; currency?: string }) {
  const awarded = input.won ? input.amountAwarded : undefined;
  assertCurrency(awarded, input.currency);
  await db.$transaction(async (tx) => {
    const { count } = await tx.fundingOpportunity.updateMany({ where: { id, status: "SUBMITTED" }, data: { status: input.won ? "WON" : "NOT_SELECTED", resultNote: input.note ?? null, resultAt: new Date(), ...(awarded ? { amountAwarded: awarded, currency: input.currency } : {}) } });
    if (count !== 1) throw conflict("A result can be recorded only after it was submitted");
    await record(tx, actor, "result", id);
  });
}

// ---- Targets and the overview ----------------------------------------------------------------------------------

export type FundingTargets = { year: number; currency: string; amount: string; alreadyRaised: string; applications: number };

export async function fundingTargets(db: PrismaClient, year: number): Promise<FundingTargets | null> {
  const row = await db.companySetting.findUnique({ where: { key: `${TARGETS_KEY}.${year}` } });
  return row ? (JSON.parse(row.value) as FundingTargets) : null;
}

export async function saveFundingTargets(db: PrismaClient, actor: AuthUser, input: FundingTargets) {
  const key = `${TARGETS_KEY}.${input.year}`;
  await db.$transaction(async (tx) => {
    const value = JSON.stringify(input);
    await tx.companySetting.upsert({ where: { key }, update: { value }, create: { key, value } });
    await audit(tx, { actorId: actor.id, action: "funding.targets_update", entity: "CompanySetting", entityId: key, meta: input });
  });
}

type Money = { currency: string; amount: string };

/** Amounts are never added across currencies. */
function byCurrency(rows: { currency: string | null; value: Prisma.Decimal | null }[]) {
  const totals = new Map<string, Prisma.Decimal>();
  for (const { currency, value } of rows) if (currency && value) totals.set(currency, (totals.get(currency) ?? new Prisma.Decimal(0)).plus(value));
  return totals;
}
const listed = (totals: Map<string, Prisma.Decimal>): Money[] => [...totals].map(([currency, total]) => ({ currency, amount: total.toFixed(2) })).sort((a, b) => a.currency.localeCompare(b.currency));

const STAGES: [string, FundingStatus[]][] = [
  ["To decide", ["NEW"]], ["Preparing", ["PURSUING", "PREPARING", "IN_REVIEW"]], ["With owner", ["WAITING_APPROVAL", "APPROVED"]],
  ["Submitted", ["SUBMITTED"]], ["Won", ["WON"]], ["Not selected", ["NOT_SELECTED"]],
];

/**
 * The year at a glance, from what people recorded on each application. These are awards and requests, not accounting
 * figures: money received is in Finance.
 */
export async function fundingOverview(db: PrismaClient, now = new Date()) {
  const today = nairobiDay(now);
  const year = today.getUTCFullYear();
  const inYear = (value: Date | null) => !!value && nairobiDay(value).getUTCFullYear() === year;
  const ready = await databaseReady(db, "fundraising");
  const [rows, targets] = await Promise.all([!ready ? [] : db.fundingOpportunity.findMany({ select: { ...SUMMARY, submittedAt: true, resultAt: true, resultNote: true, createdAt: true, updatedAt: true } }), fundingTargets(db, year)]);
  const currency = targets?.currency ?? "KES";
  const won = rows.filter((r) => r.status === "WON" && inYear(r.resultAt));
  const lost = rows.filter((r) => r.status === "NOT_SELECTED" && inYear(r.resultAt));
  const raisedTotals = byCurrency(won.map((r) => ({ currency: r.currency, value: r.amountAwarded })));
  if (targets) raisedTotals.set(currency, (raisedTotals.get(currency) ?? new Prisma.Decimal(0)).plus(targets.alreadyRaised));
  const raised = raisedTotals.get(currency) ?? new Prisma.Decimal(0);
  const open = rows.filter((r) => r.status !== "NEW" && OPEN_STATUSES.includes(r.status));
  const pipeline = byCurrency(open.map((r) => ({ currency: r.currency, value: r.amountSought })));
  const target = targets ? new Prisma.Decimal(targets.amount) : null;
  const soon = today.getTime() + 30 * DAY;
  const recent = (value: Date | null) => !!value && value <= now && value.getTime() > now.getTime() - 30 * DAY;
  return {
    year, currency, targets,
    raised: raised.toFixed(2),
    raisedElsewhere: listed(raisedTotals).filter((m) => m.currency !== currency),
    percent: target?.gt(0) ? raised.div(target).times(100).floor().toNumber() : null,
    remaining: target ? Prisma.Decimal.max(target.minus(raised), 0).toFixed(2) : null,
    pipeline: (pipeline.get(currency) ?? new Prisma.Decimal(0)).toFixed(2),
    pipelineElsewhere: listed(pipeline).filter((m) => m.currency !== currency),
    open: open.length,
    submitted: rows.filter((r) => inYear(r.submittedAt)).length,
    won: won.length, decided: won.length + lost.length,
    stages: STAGES.map(([label, statuses]) => ({ label, count: rows.filter((r) => statuses.includes(r.status)).length })),
    startSoon: open.filter((r) => r.status !== "SUBMITTED" && r.startBy && r.startBy.getTime() <= soon).sort((a, b) => time(a.startBy) - time(b.startBy)).slice(0, 5)
      .map((r) => ({ id: r.id, name: r.name, organiser: r.organiser, startBy: r.startBy!, late: r.startBy!.getTime() <= today.getTime() })),
    awards: won.filter((r) => r.amountAwarded && r.currency).sort((a, b) => time(b.resultAt) - time(a.resultAt)).slice(0, 5)
      .map((r) => ({ id: r.id, name: r.name, organiser: r.organiser, currency: r.currency!, amount: r.amountAwarded!.toFixed(2) })),
    toDecide: rows.filter((r) => r.status === "NEW" && (!r.reviewOn || r.reviewOn <= today)).length,
    waitingOnYou: open.filter((r) => r.blockedBy).length,
    last30: {
      found: rows.filter((r) => recent(r.createdAt)).length,
      submitted: rows.filter((r) => recent(r.submittedAt)).length,
      won: rows.filter((r) => r.status === "WON" && recent(r.resultAt)).length,
      notSelected: rows.filter((r) => r.status === "NOT_SELECTED" && recent(r.resultAt)).length,
      passed: rows.filter((r) => r.status === "PASSED" && recent(r.updatedAt)).length,
      missed: rows.filter((r) => recent(r.deadline) && !r.submittedAt && WORKABLE.includes(r.status)).length,
      lessons: rows.filter((r) => r.resultNote && recent(r.resultAt)).map((r) => ({ name: r.name, won: r.status === "WON", note: r.resultNote! })),
    },
    toApprove: rows.filter((r) => r.status === "WAITING_APPROVAL").length,
    toSend: rows.filter((r) => r.status === "APPROVED").length,
  };
}
