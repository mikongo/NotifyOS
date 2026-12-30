import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { audit } from "./audit";
import { findDuplicates, insertLead, type DuplicateMatch } from "./crm";
import { badRequest, conflict, notConfigured, unauthenticated } from "./errors";
import { configSource, configValue, saveIntegrationValues } from "./integration-config";
import type { AuthUser } from "./rbac";
import { GOOGLE_FORM_EMAIL } from "./service-accounts";
import { emitWorkflow } from "./workflow-events";
import { executeRun } from "./workflows";

/**
 * The public "AI Skills for 2027" Google Form. A small script on the form (docs/google-form) signs each response with a
 * shared key and sends it here, where it becomes a lead, or a follow-up for someone already in the CRM.
 *
 * Answers are typed by strangers: they are stored as plain text, never change an existing record and never decide who is
 * told. A response is refused only for a bad signature or a malformed message, never for an odd answer.
 */
export const FORM_SOURCE = "Google Form: AI Skills for 2027";
export const FORM_BODY_LIMIT = 400_000;
const PROVIDER = "GOOGLE_FORM";
const SECRET = "GOOGLE_FORM_SECRET";
const MIN_SECRET = 32;
const DAY = 86_400_000;

// ---- The key ---------------------------------------------------------------------------------------------------

/** A short key could be guessed, so it counts as none. */
function formSecret() {
  const secret = configValue(SECRET);
  return secret && secret.length >= MIN_SECRET ? secret : null;
}

export async function googleFormStatus(db: PrismaClient) {
  const [received, last] = await Promise.all([
    db.webhookEvent.count({ where: { provider: PROVIDER } }),
    db.webhookEvent.findFirst({ where: { provider: PROVIDER }, orderBy: { receivedAt: "desc" }, select: { receivedAt: true } }),
  ]);
  return { on: !!formSecret(), onServer: configSource(SECRET) === "environment", received, lastReceivedAt: last?.receivedAt.toISOString() ?? null };
}

/** Makes the first key, or replaces the current one. It is saved encrypted and returned only here. */
export async function makeGoogleFormKey(db: PrismaClient, actor: AuthUser) {
  const key = `ngf_${randomBytes(32).toString("base64url")}`;
  await saveIntegrationValues(db, actor, { [SECRET]: key });
  return { key };
}

export async function turnOffGoogleForm(db: PrismaClient, actor: AuthUser) {
  if (configSource(SECRET) === "environment") throw conflict("This key is set on the server, so it has to be removed there");
  await saveIntegrationValues(db, actor, { [SECRET]: null });
}

export const googleFormSignature = (rawBody: string, secret: string) => createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");

function assertSigned(rawBody: string, signature: string | null) {
  const secret = formSecret();
  if (!secret) throw notConfigured("The Google Form connection is off. Turn it on in Admin → Integrations");
  const expected = Buffer.from(googleFormSignature(rawBody, secret));
  const given = Buffer.from(signature ?? "");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw unauthenticated("The signature does not match");
}

// ---- Reading a response ----------------------------------------------------------------------------------------

const answerValue = z.union([z.string(), z.array(z.union([z.string(), z.null(), z.array(z.string().nullable())]))]);
const message = z.discriminatedUnion("type", [
  z.object({ type: z.literal("test") }),
  z.object({
    type: z.literal("response"),
    responseId: z.string().regex(/^[\w-]{1,300}$/),
    submittedAt: z.iso.datetime().nullish(),
    answers: z.array(z.object({ itemId: z.string().max(40), question: z.string(), answer: answerValue })).min(1).max(100),
  }),
]);
type FormResponse = Extract<z.infer<typeof message>, { type: "response" }>;

/** The form's own question ids, which stay the same when a question is reworded. The pattern is for one that was replaced. */
const QUESTIONS = {
  name: ["225759760", /\bname\b/i],
  email: ["2055370655", /\be-?mail\b/i],
  phone: ["1188310840", /\bphone\b/i],
  describes: ["1420223374", /best describes you/i],
  sparked: ["1169014891", /sparked your interest/i],
  support: ["274325814", /kind of support/i],
  call: ["939034313", /open to a .*call/i],
  callDate: ["615070954", /choose a date/i],
  callTime: ["937633004", /what time works/i],
} as const;

// What each choice means to the CRM. Matched on the start of the choice, which is the part least likely to be reworded.
const INTERESTS: [string, RegExp][] = [
  ["Learn AI", /^(AI Training|I want to learn how to use AI|I want to develop practical AI skills)/i],
  ["Automation", /^(AI Implementation|I want to automate)/i],
  ["Wants an agent or AI solution built", /^Solution Development/i],
  ["AI consultation", /^(AI Consultation|I need guidance on where)/i],
  ["Not sure yet", /^I'm not sure yet/i],
];

/** Half an emoji, which the database refuses. */
const whole = (text: string) => text.replace(/\p{Surrogate}/gu, "");
export const cut = (text: string, max: number) => (text.length > max ? `${whole(text.slice(0, max)).trimEnd()} [shortened]` : text);

/** Removes characters that Postgres refuses, or that can hide or reorder text on screen. */
export const plain = (text: string) => whole(text).replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").trim();
export const oneLine = (text: string) => plain(text).replace(/\s+/g, " ");

const choices = (answer: z.infer<typeof answerValue>) => (typeof answer === "string" ? [answer] : answer.map((part) => (Array.isArray(part) ? part.filter(Boolean).join(", ") : part ?? ""))).map(plain).filter(Boolean);

export function readResponse(response: FormResponse) {
  const answers = response.answers.map((entry) => ({ itemId: entry.itemId, question: cut(oneLine(entry.question), 300), choices: choices(entry.answer) })).filter((entry) => entry.choices.length > 0);
  const pick = ([id, pattern]: readonly [string, RegExp]) => (answers.find((entry) => entry.itemId === id) ?? answers.find((entry) => pattern.test(entry.question)))?.choices ?? [];
  const first = (question: readonly [string, RegExp]) => oneLine(pick(question).join(", "));

  const typedEmail = first(QUESTIONS.email);
  const email = z.string().email().max(254).safeParse(typedEmail).success ? typedEmail.toLowerCase() : null;
  const typedPhone = first(QUESTIONS.phone);
  const digits = typedPhone.replace(/\D/g, "").length;
  // Too few digits would match strangers to each other. Whatever was typed is still kept with the answers.
  const phone = digits >= 7 && digits <= 15 && typedPhone.length <= 40 ? typedPhone : null;
  const picked = [...pick(QUESTIONS.support), ...pick(QUESTIONS.sparked)].map((choice) => choice.replace(/’/g, "'"));
  const interests = INTERESTS.filter(([, pattern]) => picked.some((choice) => pattern.test(choice))).map(([label]) => label);
  const when = [first(QUESTIONS.callDate), first(QUESTIONS.callTime)].filter(Boolean).join(", ");
  const summary = [
    `Interested in: ${interests.join(", ") || "not stated"}`,
    first(QUESTIONS.describes) && `Describes themselves as: ${cut(first(QUESTIONS.describes), 200)}`,
    first(QUESTIONS.call) && `Discovery call: ${cut(first(QUESTIONS.call), 200)}${when ? ` Asked for ${cut(when, 100)} (Kenya time)` : ""}`,
  ].filter(Boolean).join("\n");
  const text = cut(answers.map((entry) => `${entry.question}\n${cut(entry.choices.join("\n"), 5000)}`).join("\n\n"), 30_000);
  return {
    name: whole(first(QUESTIONS.name).slice(0, 120)) || email || "Name not given",
    email, phone, interests, summary, text,
    hash: createHash("sha256").update(JSON.stringify(answers.map((entry) => [entry.itemId, entry.choices]))).digest("hex"),
  };
}

// ---- Saving it -------------------------------------------------------------------------------------------------

type Target = { leadId?: string; contactId?: string };
type Saved = { status: "created" | "matched" | "updated" | "duplicate"; runKey?: string };

/** Same email before same phone, and an open lead before a contact. A shared company alone is not the same person. */
function samePerson(matches: DuplicateMatch[]) {
  const people = matches.filter((match) => match.type !== "organisation" && match.reason !== "Same company");
  const rank = (match: DuplicateMatch) => (match.reason === "Same email" ? 0 : 2) + (match.type === "lead" ? 0 : 1);
  return people.sort((a, b) => rank(a) - rank(b))[0];
}

/** Shown as the author of what the form sends. It has no role and can never be signed in to. */
async function formUser(tx: Prisma.TransactionClient) {
  const user = await tx.user.upsert({
    where: { email: GOOGLE_FORM_EMAIL }, update: {}, create: { email: GOOGLE_FORM_EMAIL, name: "Google Form", status: "ACTIVE", emailNotifications: false }, select: { id: true },
  });
  return user.id;
}

/** An activity on a lead that was converted since, or on a contact, also belongs on the organisation's page. */
async function links(tx: Prisma.TransactionClient, target: Target) {
  if (target.leadId) {
    const lead = await tx.lead.findUniqueOrThrow({ where: { id: target.leadId }, select: { convertedOrganisationId: true, convertedContactId: true, convertedOpportunityId: true } });
    return { leadId: target.leadId, organisationId: lead.convertedOrganisationId, contactId: lead.convertedContactId, opportunityId: lead.convertedOpportunityId };
  }
  const contact = await tx.contact.findUniqueOrThrow({ where: { id: target.contactId }, select: { organisationId: true } });
  return { contactId: target.contactId, organisationId: contact.organisationId };
}

async function save(tx: Prisma.TransactionClient, response: FormResponse, now: Date): Promise<Saved> {
  // One at a time, so two responses from the same new person cannot both find nobody and make two leads.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('google-form'))`;
  const { responseId } = response;
  const details = readResponse(response);
  const claimed = await tx.webhookEvent.createMany({ data: [{ provider: PROVIDER, eventId: responseId }], skipDuplicates: true });
  // The audit row says where a response went, so one that is edited in Google follows it there and never makes a second lead.
  const before = claimed.count === 1 ? null : await tx.auditLog.findFirst({ where: { entity: "GoogleFormResponse", entityId: responseId }, orderBy: { createdAt: "desc" }, select: { meta: true } });
  const earlier = before?.meta as (Target & { hash: string }) | null | undefined;
  if (claimed.count === 0 && (!earlier || earlier.hash === details.hash)) return { status: "duplicate" };

  const matches = earlier ? [] : await findDuplicates(tx, { email: details.email, phone: details.phone });
  const match = samePerson(matches);
  const createdById = await formUser(tx);
  const sent = `Sent ${(response.submittedAt ? new Date(response.submittedAt) : now).toLocaleString("en-GB", { timeZone: "Africa/Nairobi", dateStyle: "medium", timeStyle: "short" })} (Kenya time)`;
  const organisation = matches.find((entry) => entry.type === "organisation");
  const body = [sent, match && `Matched to ${match.name}: ${match.reason.toLowerCase()}`, !match && organisation && `May belong to ${organisation.name}: ${organisation.reason.toLowerCase()}`, "", details.summary, "", details.text]
    .filter((line) => typeof line === "string").join("\n");
  const label = details.interests.join(", ") || "interest not stated";
  const record = (status: Saved["status"], target: Target) => audit(tx, { action: `google_form.${status}`, entity: "GoogleFormResponse", entityId: responseId, meta: { ...target, hash: details.hash } });

  if (!earlier && !match) {
    // No owner: new_lead then tells everyone who looks after the CRM, and one of them takes it.
    const lead = await insertLead(tx, null, { name: details.name, email: details.email, phone: details.phone, source: FORM_SOURCE, notes: details.summary });
    await tx.activity.create({ data: { type: "NOTE", subject: `Google Form response: ${label}`, body, leadId: lead.id, createdById } });
    await record("created", { leadId: lead.id });
    return { status: "created", runKey: `new_lead:${lead.id}` };
  }

  const target: Target = earlier ? { leadId: earlier.leadId, contactId: earlier.contactId } : match!.type === "lead" ? { leadId: match!.id } : { contactId: match!.id };
  const activity = await tx.activity.create({
    data: { type: "TASK", subject: `${earlier ? "Changed" : "New"} Google Form response: ${label}`, body, dueAt: new Date(now.getTime() + DAY), ...await links(tx, target), createdById },
  });
  await record(earlier ? "updated" : "matched", target);
  const runKey = `form_response:${activity.id}`;
  await emitWorkflow(tx, { type: "form_response", key: runKey, payload: { activityId: activity.id } });
  return { status: earlier ? "updated" : "matched", runKey };
}

export async function handleGoogleForm(db: PrismaClient, rawBody: string, signature: string | null, now = new Date()): Promise<{ status: Saved["status"] | "test" }> {
  assertSigned(rawBody, signature);
  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    throw badRequest("Body is not valid JSON");
  }
  const parsed = message.parse(json);
  if (parsed.type === "test") return { status: "test" };
  const { status, runKey } = await db.$transaction((tx) => save(tx, parsed, now), { maxWait: 10_000, timeout: 20_000 });
  // The live site may have no worker, so people are told now. If this fails the run stays saved for the worker to retry.
  if (runKey) {
    try {
      const run = await db.workflowRun.findUnique({ where: { dedupeKey: runKey }, select: { id: true } });
      if (run) await executeRun(db, run.id, { now });
    } catch (error) {
      console.error("Google Form notification failed:", error instanceof Error ? error.name : "unknown");
    }
  }
  return { status };
}
