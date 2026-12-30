import { randomUUID } from "node:crypto";
import type { EmailDraft, Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { audit } from "./audit";
import { confidentialIds, documentAccessFilter, downloadVersion } from "./documents";
import { emailConfigured, mailAddress, sendWritten } from "./email";
import { canAnswer, getInboxEmail, replySubject } from "./email-inbox";
import { emailTemplate, previewEmail } from "./email-template";
import { AppError, badRequest, conflict, forbidden, notConfigured, notFound } from "./errors";
import { keepSentCopy, mailboxConfigured, type KeepCopy } from "./mailbox";
import type { Permission } from "./permissions";
import { invoiceDocument, proposalDocument, quotationDocument, type Printable } from "./printables";
import { hasPermission, type AuthUser } from "./rbac";
import { databaseReady, requireDatabase } from "./readiness";

/**
 * Emails written here, by a person or drafted by an agent. Only a person with email.send can send one, only the exact
 * version they read, and only once. HR and confidential documents can never be attached.
 */
const MAX_FILES_BYTES = 15 * 1024 * 1024;
const STUCK_MS = 5 * 60_000;

const RECORDS = {
  invoice: { permission: "finance.read", print: invoiceDocument },
  quotation: { permission: "sales.read", print: quotationDocument },
  proposal: { permission: "sales.read", print: proposalDocument },
} satisfies Record<string, { permission: Permission; print: (db: PrismaClient, id: string) => Promise<Printable> }>;

export const attachmentInput = z.object({ kind: z.enum(["document", "invoice", "quotation", "proposal"]), id: z.string().uuid() });
const attachment = attachmentInput.extend({ name: z.string(), versionId: z.string().uuid().optional() });
export type Attachment = z.infer<typeof attachment>;
export const attachmentsOf = (draft: Pick<EmailDraft, "attachments">) => z.array(attachment).parse(draft.attachments);

/** What this person could attach. HR and confidential documents are left out. */
export async function attachable(db: PrismaClient, user: AuthUser) {
  const can = (kind: keyof typeof RECORDS) => hasPermission(user, RECORDS[kind].permission);
  const [documents, invoices, quotations, proposals] = await Promise.all([
    hasPermission(user, "documents.read") ? db.document.findMany({ where: { AND: [documentAccessFilter(user), { isHr: false, currentVersionId: { not: null } }] }, orderBy: { updatedAt: "desc" }, take: 300, select: { id: true, title: true } }) : [],
    can("invoice") ? db.invoice.findMany({ where: { status: { notIn: ["DRAFT", "PENDING_APPROVAL", "VOID"] } }, orderBy: { createdAt: "desc" }, take: 100, select: { id: true, number: true, organisation: { select: { name: true } } } }) : [],
    can("quotation") ? db.quotation.findMany({ orderBy: { createdAt: "desc" }, take: 100, select: { id: true, number: true } }) : [],
    can("proposal") ? db.proposal.findMany({ orderBy: { createdAt: "desc" }, take: 100, select: { id: true, title: true } }) : [],
  ]);
  const confidential = await confidentialIds(db, documents.map((d) => d.id));
  return [
    ...documents.filter((d) => !confidential.has(d.id)).map((d) => ({ kind: "document" as const, id: d.id, name: d.title })),
    ...invoices.map((i) => ({ kind: "invoice" as const, id: i.id, name: `Invoice ${i.number}, ${i.organisation.name}` })),
    ...quotations.map((q) => ({ kind: "quotation" as const, id: q.id, name: `Quotation ${q.number}` })),
    ...proposals.map((p) => ({ kind: "proposal" as const, id: p.id, name: `Proposal: ${p.title}` })),
  ];
}

/** Checks each one again and fixes the document version, so what is approved is what goes. */
async function chosen(db: PrismaClient, actor: AuthUser, items: z.infer<typeof attachmentInput>[], before: Attachment[]): Promise<Attachment[]> {
  const result: Attachment[] = [];
  for (const { kind, id } of items) {
    const kept = before.find((item) => item.kind === kind && item.id === id);
    if (kept) { result.push(kept); continue; }
    if (kind === "document") {
      const document = hasPermission(actor, "documents.read") ? await db.document.findFirst({ where: { AND: [{ id }, documentAccessFilter(actor)] }, select: { title: true, isHr: true, currentVersionId: true } }) : null;
      if (!document?.currentVersionId) throw notFound("That document was not found");
      if (document.isHr || (await confidentialIds(db, [id])).has(id)) throw conflict("HR and confidential documents cannot be emailed from here");
      result.push({ kind, id, name: document.title, versionId: document.currentVersionId });
    } else {
      if (!hasPermission(actor, RECORDS[kind].permission)) throw forbidden();
      const { filename } = await RECORDS[kind].print(db, id);
      result.push({ kind, id, name: filename });
    }
  }
  return result;
}

async function filesFor(db: PrismaClient, actor: AuthUser, items: Attachment[]) {
  const files: { filename: string; contentType: string; content: Buffer }[] = [];
  for (const item of items) {
    if (item.kind === "document") {
      const document = await db.document.findUnique({ where: { id: item.id }, select: { isHr: true } });
      if (document?.isHr || (await confidentialIds(db, [item.id])).has(item.id)) throw conflict(`"${item.name}" is now HR or confidential, so it cannot be emailed. Remove it`);
      const file = await downloadVersion(db, actor, item.id, item.versionId).catch((error) => { throw error instanceof AppError && error.status === 404 ? conflict(`You cannot open "${item.name}". Remove it, or ask someone who can`) : error; });
      files.push({ filename: file.filename, contentType: file.mimeType, content: Buffer.from(file.content) });
    } else {
      if (!hasPermission(actor, RECORDS[item.kind].permission)) throw forbidden(`You cannot open "${item.name}"`);
      if (item.kind === "invoice" && await db.invoice.count({ where: { id: item.id, status: { in: ["DRAFT", "PENDING_APPROVAL", "VOID"] } } })) throw conflict(`"${item.name}" has not been issued, or is void. Remove it`);
      const printable = await RECORDS[item.kind].print(db, item.id);
      // Loaded only here: the PDF maker does not run inside a page, and the pages use this file too.
      const { renderPdf } = await import("./letterhead");
      files.push({ filename: printable.filename, contentType: "application/pdf", content: await renderPdf(printable.spec) });
    }
  }
  if (files.reduce((sum, file) => sum + file.content.length, 0) > MAX_FILES_BYTES) throw badRequest("The attached files are over 15 MB together, which most mail servers refuse");
  return files;
}

// ---- Writing ---------------------------------------------------------------------------------------------------

const writers = { createdBy: { select: { name: true, email: true } }, sentBy: { select: { name: true, email: true } }, inReplyTo: { select: { id: true, subject: true, fromName: true, fromAddress: true, receivedAt: true, text: true, messageId: true } } } as const;

/** An email whose sending was cut off may have gone, so it is never put back by itself. */
const settleStuck = (db: PrismaClient) => db.emailDraft.updateMany({ where: { status: "SENDING", updatedAt: { lt: new Date(Date.now() - STUCK_MS) } }, data: { status: "UNCERTAIN", problem: "Sending was interrupted" } });

export async function listDrafts(db: PrismaClient, sent: boolean) {
  if (!await databaseReady(db, "email")) return [];
  await settleStuck(db);
  return db.emailDraft.findMany({
    where: { status: sent ? "SENT" : { in: ["DRAFT", "SENDING", "UNCERTAIN"] } }, orderBy: sent ? { sentAt: "desc" } : { updatedAt: "desc" }, take: 200,
    select: { id: true, to: true, subject: true, status: true, byAgent: true, sentAt: true, updatedAt: true, attachments: true, createdBy: writers.createdBy, sentBy: writers.sentBy, inReplyTo: { select: { priority: true } } },
  });
}

export async function getDraft(db: PrismaClient, id: string) {
  await requireDatabase(db, "email");
  await settleStuck(db);
  const draft = await db.emailDraft.findUnique({ where: { id }, include: writers });
  if (!draft || draft.status === "DISCARDED") throw notFound("That email was not found");
  return draft;
}

/** A new email, or a reply. An unsent reply that is already there is opened instead of making a second one. */
export async function startDraft(db: PrismaClient, actor: AuthUser, input: { inReplyToId?: string; to?: string[]; subject?: string; body?: string }) {
  await requireDatabase(db, "email");
  const email = input.inReplyToId ? await getInboxEmail(db, input.inReplyToId) : null;
  const open = email ? await db.emailDraft.findFirst({ where: { inReplyToId: email.id, status: "DRAFT" }, select: { id: true } }) : null;
  if (open) return open;
  return db.$transaction(async (tx) => {
    const draft = await tx.emailDraft.create({
      data: { inReplyToId: email?.id, to: email && canAnswer(email.replyTo) ? [email.replyTo] : input.to ?? [], subject: email ? replySubject(email.subject) : input.subject ?? "", body: input.body ?? "", createdById: actor.id }, select: { id: true },
    });
    await audit(tx, { actorId: actor.id, action: "email.draft", entity: "EmailDraft", entityId: draft.id });
    return draft;
  });
}

/** For the Inbox agent: words only, on a reply nobody has sent. A person's own draft is never overwritten. */
export async function saveAgentReply(db: PrismaClient, actor: AuthUser, input: { emailId: string; body: string }) {
  const email = await getInboxEmail(db, input.emailId);
  if (email.private) throw conflict("This email is kept away from the AI, so a person has to write the reply");
  if (!canAnswer(email.replyTo)) throw conflict("This address does not take replies");
  const open = await db.emailDraft.findFirst({ where: { inReplyToId: email.id, status: "DRAFT" } });
  if (open && !open.byAgent) throw conflict("Someone is already writing a reply to this email");
  const draft = open
    ? (await db.emailDraft.updateMany({ where: { id: open.id, status: "DRAFT", version: open.version }, data: { body: input.body, version: { increment: 1 } } }), open)
    : await db.emailDraft.create({ data: { inReplyToId: email.id, to: [email.replyTo], subject: replySubject(email.subject), body: input.body, byAgent: true, createdById: actor.id } });
  return { draftId: draft.id, note: "Saved as a draft. A person reads, approves and sends it on the Email page." };
}

export type DraftInput = { version: number; to: string[]; cc: string[]; subject: string; body: string; attachments: z.infer<typeof attachmentInput>[] };

/** Refused when someone else changed it since it was opened, so nobody's words are lost unseen. */
export async function saveEmailDraft(db: PrismaClient, actor: AuthUser, id: string, input: DraftInput) {
  const draft = await getDraft(db, id);
  if (draft.status !== "DRAFT") throw conflict("This email can no longer be changed");
  const attachments = await chosen(db, actor, input.attachments, attachmentsOf(draft));
  const saved = await db.emailDraft.updateMany({
    where: { id, status: "DRAFT", version: input.version },
    // Once a person has edited it, it is theirs, and an agent leaves it alone.
    data: { to: input.to, cc: input.cc, subject: input.subject, body: input.body, attachments: attachments as Prisma.InputJsonValue, version: { increment: 1 }, problem: null, byAgent: false, ...(draft.createdById ? {} : { createdById: actor.id }) },
  });
  if (saved.count !== 1) throw conflict("Someone else changed this email. Reload the page to see their version");
  return { version: input.version + 1 };
}

export async function discardDraft(db: PrismaClient, actor: AuthUser, id: string) {
  await requireDatabase(db, "email");
  const done = await db.emailDraft.updateMany({ where: { id, status: "DRAFT" }, data: { status: "DISCARDED" } });
  if (done.count !== 1) throw conflict("Only an unsent email can be discarded");
  await audit(db, { actorId: actor.id, action: "email.discard", entity: "EmailDraft", entityId: id });
}

type Draft = Awaited<ReturnType<typeof getDraft>>;
const contentOf = (draft: Draft, sender: string | null) => ({
  paragraphs: draft.body.split(/\n{2,}/).map((part) => part.trim()).filter(Boolean), sender,
  quoted: draft.inReplyTo ? { heading: `On ${draft.inReplyTo.receivedAt.toLocaleString("en-GB", { timeZone: "Africa/Nairobi", dateStyle: "medium", timeStyle: "short" })}, ${draft.inReplyTo.fromName ?? draft.inReplyTo.fromAddress} wrote:`, text: draft.inReplyTo.text.slice(0, 10_000) } : undefined,
});
const nameOf = async (db: PrismaClient, id: string) => (await db.user.findUnique({ where: { id }, select: { name: true } }))?.name ?? null;

export async function draftPreview(db: PrismaClient, viewer: AuthUser, id: string) {
  const draft = await getDraft(db, id);
  return { html: previewEmail(contentOf(draft, draft.status === "SENT" ? draft.sentBy?.name ?? null : await nameOf(db, viewer.id)), await emailTemplate(db)) };
}

// ---- Sending ---------------------------------------------------------------------------------------------------

export type Sender = typeof sendWritten;
const address = z.string().email().max(254);

/** True when the server certainly did not take the email, so it is safe to try again. */
function certainlyNotSent(error: unknown) {
  const { code, responseCode } = error as { code?: string; responseCode?: number };
  return error instanceof AppError || (responseCode ?? 0) >= 400 || code === "EENVELOPE";
}

export async function approveAndSend(db: PrismaClient, actor: AuthUser, id: string, version: number, options: { send?: Sender; keepCopy?: KeepCopy } = {}) {
  if (!hasPermission(actor, "email.send")) throw forbidden("Only someone who approves emails can send one");
  if (!emailConfigured()) throw notConfigured("Email is not set up. Add the details in Admin → Integrations");
  const draft = await getDraft(db, id);
  if (draft.status !== "DRAFT") throw conflict("This email was already sent, or is being sent");
  if (draft.version !== version) throw conflict("This email changed after you opened it. Read it again before sending");
  if (!draft.to.length) throw badRequest("Add who it is to");
  if ([...draft.to, ...draft.cc].some((to) => !address.safeParse(to).success)) throw badRequest("One of the addresses is not valid");
  if (!draft.subject.trim() || !draft.body.trim()) throw badRequest("Write a subject and a message first");
  if (/\[CHECK\b/i.test(`${draft.subject}\n${draft.body}`)) throw badRequest("Fill in or remove every [CHECK: ...] first");
  const attachments = attachmentsOf(draft);
  const files = await filesFor(db, actor, attachments);
  const [template, sender] = [await emailTemplate(db), await nameOf(db, actor.id)];
  const messageId = `<${randomUUID()}@${mailAddress()!.split("@")[1]}>`;

  // Claimed first: two presses, or two people, must never send it twice.
  const claimed = await db.emailDraft.updateMany({ where: { id, status: "DRAFT", version }, data: { status: "SENDING", sentById: actor.id, problem: null } });
  if (claimed.count !== 1) throw conflict("This email changed or is already being sent");
  let sent: Awaited<ReturnType<Sender>>;
  try {
    sent = await (options.send ?? sendWritten)({ to: draft.to, cc: draft.cc, subject: draft.subject.trim(), content: contentOf(draft, sender), files, messageId, inReplyTo: draft.inReplyTo && !/^(none|unreadable):/.test(draft.inReplyTo.messageId) ? draft.inReplyTo.messageId : undefined }, template);
  } catch (error) {
    const safe = certainlyNotSent(error);
    const problem = error instanceof AppError ? error.message : safe ? "The mail server refused it. Check the addresses, and the email details in Admin → Integrations" : "The mail server did not answer, so it may have gone. Check the Sent folder of your mailbox";
    await db.emailDraft.update({ where: { id }, data: { status: safe ? "DRAFT" : "UNCERTAIN", problem, ...(safe ? { sentById: null } : {}) } });
    throw new AppError("email_failed", 502, problem);
  }
  await db.$transaction(async (tx) => {
    await tx.emailDraft.update({ where: { id }, data: { status: "SENT", sentAt: new Date(), problem: sent.refused.length ? `Not accepted for: ${sent.refused.join(", ")}` : null } });
    if (draft.inReplyToId) await tx.inboxEmail.updateMany({ where: { id: draft.inReplyToId, handledAt: null }, data: { handledAt: new Date(), handledById: actor.id } });
    await audit(tx, { actorId: actor.id, action: "email.send", entity: "EmailDraft", entityId: id, meta: { to: draft.to, cc: draft.cc, version, attachments: attachments.map((item) => item.name) } });
  });
  // The email has gone, so a missing copy in the Sent folder is not a failure.
  if (options.keepCopy || mailboxConfigured()) await (options.keepCopy ?? keepSentCopy)(sent.raw).catch(() => console.warn("[email] No copy was kept in the Sent folder"));
  return { refused: sent.refused };
}

/** After someone looked in the mailbox: it did go, or it did not and may be tried again. */
export async function settleUncertain(db: PrismaClient, actor: AuthUser, id: string, sent: boolean) {
  if (!hasPermission(actor, "email.send")) throw forbidden();
  await requireDatabase(db, "email");
  const done = await db.emailDraft.updateMany({ where: { id, status: "UNCERTAIN" }, data: sent ? { status: "SENT", sentAt: new Date(), problem: null } : { status: "DRAFT", sentById: null, problem: null } });
  if (done.count !== 1) throw conflict("This email is not waiting for an answer");
  await audit(db, { actorId: actor.id, action: sent ? "email.confirm_sent" : "email.confirm_not_sent", entity: "EmailDraft", entityId: id });
}
