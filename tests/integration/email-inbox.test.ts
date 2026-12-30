import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { simpleParser } from "mailparser";
import { findTool } from "../../packages/services/src/agent-tools";
import { uploadDocument } from "../../packages/services/src/documents";
import { approveAndSend, attachable, discardDraft, getDraft, saveAgentReply, saveEmailDraft, settleUncertain, startDraft } from "../../packages/services/src/email-drafts";
import { applicationEmails, checkInbox, inboxStatus, leadFromEmail, listInbox, setInboxReading, updateInboxEmail } from "../../packages/services/src/email-inbox";
import { DEFAULT_TEMPLATE, emailTemplate, saveTemplatePicture, saveTemplateText } from "../../packages/services/src/email-template";
import { saveOpportunity } from "../../packages/services/src/fundraising";
import { loadSessionUser } from "../../packages/services/src/identity";
import { resetConfigCache } from "../../packages/services/src/integration-config";
import { navCounts } from "../../packages/services/src/nav-counts";
import type { ModelRequest, ResponsesClient } from "../../packages/services/src/openai";
import { assertTestDatabase, makeUser, resetDatabase } from "../support/db";
import { makePdf } from "../support/files";
import { PASSWORD, rawEmail, startMailServer } from "../support/mail-server";

const db = new PrismaClient();
const env = { ...process.env };
type Actor = NonNullable<Awaited<ReturnType<typeof loadSessionUser>>>;
type Mail = Awaited<ReturnType<typeof startMailServer>>;
let mail: Mail, boss: Actor, founder: Actor, fundraiser: Actor, sales: Actor;

const load = async (email: string, roles: string[]) => { const user = await makeUser(db, email, roles); await db.user.update({ where: { id: user.id }, data: { name: email.split("@")[0] } }); return (await loadSessionUser(db, user.id, user.sessionVersion))!; };
/** A model that sorts by a rule, and keeps what it was shown. */
const model = (answer: (request: ModelRequest) => Record<string, unknown> | null) => {
  const seen: ModelRequest[] = [];
  const client: ResponsesClient = async (request) => {
    seen.push(request);
    const args = answer(request);
    return { output: args ? [{ type: "function_call", call_id: "1", name: "sort_email", arguments: JSON.stringify(args) }] : [], usage: { input_tokens: 10, output_tokens: 5 } };
  };
  return { client, seen };
};
const plainAnswer = { priority: "NEEDS_REPLY", topic: "CLIENT", summary: "They ask for a call.", reply: "Hello,\n\nThank you for writing." };
const check = (client: ResponsesClient = model(() => plainAnswer).client, now?: Date) => checkInbox(db, { force: true, client, now });

beforeAll(async () => { assertTestDatabase(); mail = await startMailServer(); });
afterAll(async () => { mail.stop(); await db.$disconnect(); });
beforeEach(async () => {
  await resetDatabase(db);
  resetConfigCache();
  mail.stop();
  mail = await startMailServer();
  Object.assign(process.env, { SMTP_HOST: "mail.test", SMTP_USER: "info@notify.test", SMTP_PASSWORD: PASSWORD, EMAIL_FROM: "Notify OS <info@notify.test>", MAIL_STAND_IN_IMAP_PORT: String(mail.imapPort), MAIL_STAND_IN_SMTP_PORT: String(mail.smtpPort) });
  boss = await load("boss@example.test", ["SUPER_ADMIN"]);
  founder = await load("founder@example.test", ["FOUNDER_DIRECTOR"]);
  fundraiser = await load("fundraiser@example.test", ["FUNDRAISING"]);
  sales = await load("sales@example.test", ["BUSINESS_DEVELOPMENT"]);
});
afterEach(() => { process.env = { ...env }; resetConfigCache(); });

describe("reading the mailbox", () => {
  it("does nothing until someone turns it on", async () => {
    mail.deliver(rawEmail({ from: "a@sender.test", subject: "Hello", text: "Hi" }));
    expect(await check()).toEqual({ ran: false, received: 0, sorted: 0 });
    expect(mail.commands).toEqual([]);
  });

  it("copies each email once as plain text, and never changes the mailbox", async () => {
    await setInboxReading(db, boss, true);
    mail.deliver(rawEmail({ from: '"Asha O" <asha@client.test>', subject: "A call?", html: "<p>Can we <b>talk</b>?</p><script>alert(1)</script>", id: "one@client.test", file: "brief.pdf" }));
    expect(await check()).toEqual({ ran: true, received: 1, sorted: 1 });
    mail.deliver(rawEmail({ from: "b@client.test", subject: "Second", text: "Two" }));
    expect((await check()).received).toBe(1);
    expect((await check()).received).toBe(0);
    // A rebuilt mailbox gives every message a new number, and they are still known by their own id.
    mail.state.uidValidity = 2;
    expect((await check()).received).toBe(0);
    const [email] = await db.inboxEmail.findMany({ orderBy: { receivedAt: "asc" } });
    expect(email).toMatchObject({ messageId: "<one@client.test>", fromName: "Asha O", fromAddress: "asha@client.test", files: ["brief.pdf"], priority: "NEEDS_REPLY", summary: "They ask for a call." });
    expect(email.text).toContain("Can we talk?");
    expect(email.text).not.toMatch(/<|alert/);
    expect(mail.commands.some((command) => /^(SELECT|UID (STORE|MOVE|COPY)|STORE|EXPUNGE|DELETE)/i.test(command))).toBe(false);
    expect(mail.commands.some((command) => /BODY\[/i.test(command))).toBe(false);
  });

  it("looks only every few minutes by itself, and one check at a time", async () => {
    await setInboxReading(db, boss, true);
    const { client } = model(() => plainAnswer);
    const results = await Promise.all([checkInbox(db, { client }), checkInbox(db, { client }), checkInbox(db, { client })]);
    expect(results.filter((result) => result.ran)).toHaveLength(1);
    expect((await checkInbox(db, { client })).ran).toBe(false);
    expect((await checkInbox(db, { client, now: new Date(Date.now() + 5 * 60_000) })).ran).toBe(true);
  });

  it("makes a person's own check wait for one that is running, and says so when that takes too long", async () => {
    await setInboxReading(db, boss, true);
    mail.deliver(rawEmail({ from: "a@client.test", subject: "One", text: "Hi" }));
    let finish = () => {};
    const slow: ResponsesClient = async (request) => { await new Promise<void>((resolve) => { finish = resolve; }); return model(() => plainAnswer).client(request); };
    const running = checkInbox(db, { client: slow });
    await expect.poll(() => db.agentRun.count()).toBe(1);
    await expect(checkInbox(db, { force: true, waitMs: 600 })).rejects.toThrow(/still being checked/);
    const mine = checkInbox(db, { force: true, client: model(() => plainAnswer).client });
    finish();
    expect(await running).toMatchObject({ sorted: 1 });
    expect(await mine).toEqual({ ran: true, received: 0, sorted: 0 });
  });

  it("says why it could not read, without the server's words", async () => {
    await setInboxReading(db, boss, true);
    process.env.SMTP_PASSWORD = "wrong";
    await check();
    expect(await inboxStatus(db)).toMatchObject({ on: true, problem: "The mail server refused the username or password" });
  });
});

describe("sorting", () => {
  beforeEach(() => setInboxReading(db, boss, true));

  it("links a result to its application, tells its owner, and changes nothing about the application", async () => {
    const item = await saveOpportunity(db, boss, { name: "Green Grant 2027", kind: "GRANT", organiser: "Green Fund", officialLink: "https://green.test/grant" });
    await db.fundingOpportunity.update({ where: { id: item.id }, data: { status: "SUBMITTED", ownerId: fundraiser.id } });
    mail.deliver(rawEmail({ from: "team@green.test", subject: "Your application", text: "You have been selected." }));
    const { client, seen } = model(() => ({ priority: "URGENT", topic: "APPLICATION", summary: "The email says we were selected.", applicationId: item.id, reply: "Hello,\n\nThank you. [CHECK: accept?]" }));
    await check(client);
    expect(seen[0].tools.map((tool) => tool.name)).toEqual(["sort_email"]);
    expect(seen[0].instructions).toContain("Green Grant 2027");
    expect((await db.fundingOpportunity.findUniqueOrThrow({ where: { id: item.id } })).status).toBe("SUBMITTED");
    expect(await applicationEmails(db, item.id)).toMatchObject([{ subject: "Your application", summary: "The email says we were selected." }]);
    const told = await db.notification.findMany({ where: { title: "Email about Green Grant 2027" } });
    expect(told.map((n) => n.userId).sort()).toEqual([boss.id, founder.id, fundraiser.id].sort());
    expect(told.find((n) => n.userId === fundraiser.id)?.href).toBe(`/fundraising/${item.id}`);
    expect((await navCounts(db, founder)).email).toBe(1);
    expect((await navCounts(db, fundraiser)).email).toBe(0);
    expect(mail.sent).toHaveLength(0);
  });

  it("ignores a made-up application and an answer that is not usable, and tries that one at most three times", async () => {
    mail.deliver(rawEmail({ from: "a@x.test", subject: "One", text: "Hi" }));
    await check(model(() => ({ ...plainAnswer, applicationId: crypto.randomUUID() })).client);
    expect(await db.inboxEmail.findFirstOrThrow()).toMatchObject({ priority: "NEEDS_REPLY", opportunityId: null });
    mail.deliver(rawEmail({ from: "a@x.test", subject: "Two", text: "Hi" }));
    const bad = model(() => ({ priority: "SEND_MONEY" }));
    for (let i = 0; i < 5; i++) await check(bad.client);
    expect(bad.seen).toHaveLength(3);
    expect(await db.inboxEmail.findFirstOrThrow({ where: { subject: "Two" } })).toMatchObject({ priority: "UNSORTED", sortedAt: null });
  });

  it("never shows the AI an email that looks like HR, bank or sign-in details", async () => {
    mail.deliver(rawEmail({ from: "a@x.test", subject: "My payslip", text: "Attached" }));
    mail.deliver(rawEmail({ from: "bank@x.test", subject: "Hello", text: "Your verification code is 1234" }));
    const { client, seen } = model(() => plainAnswer);
    await check(client);
    expect(seen).toHaveLength(0);
    const [email] = await listInbox(db);
    expect(email).toMatchObject({ private: true, priority: "UNSORTED" });
    const context = { db, user: boss } as never;
    expect(await findTool("list_emails")!.run(context, {} as never)).toEqual([]);
    await expect(findTool("read_email")!.run(context, { emailId: email.id } as never)).rejects.toThrow(/kept away from the AI/);
    await expect(saveAgentReply(db, boss, { emailId: email.id, body: "Hi" })).rejects.toThrow(/kept away/);
  });

  it("drafts no reply to a no-reply address, and leaves old mail quiet", async () => {
    mail.deliver(rawEmail({ from: "no-reply@x.test", subject: "Act now", text: "Do it" }), new Date(Date.now() - 6 * 86_400_000));
    await check(model(() => ({ ...plainAnswer, priority: "URGENT" })).client);
    expect(await db.emailDraft.count()).toBe(0);
    expect(await db.notification.count()).toBe(0);
  });

  it("stops at the agent's monthly budget and when it is turned off", async () => {
    mail.deliver(rawEmail({ from: "a@x.test", subject: "One", text: "Hi" }));
    await check(model(() => null).client);
    await db.agent.update({ where: { key: "inbox" }, data: { enabled: false } });
    const { client, seen } = model(() => plainAnswer);
    await check(client);
    await db.agent.update({ where: { key: "inbox" }, data: { enabled: true, monthlyBudgetUsd: "0.0000" } });
    await db.agent.update({ where: { key: "inbox" }, data: { monthlyBudgetUsd: "0.0001" } });
    await db.agentRun.updateMany({ data: { costUsd: "1" } });
    await check(client);
    expect(seen).toHaveLength(0);
  });

  it("makes a lead only when a person asks, once, with the duplicate check", async () => {
    mail.deliver(rawEmail({ from: '"New Person" <new@buyer.test>', subject: "Your services", text: "We want an agent" }));
    await check(model(() => ({ priority: "NEEDS_REPLY", topic: "LEAD", summary: "Wants an agent built." })).client);
    expect(await db.lead.count()).toBe(0);
    const [email] = await listInbox(db);
    const lead = await leadFromEmail(db, boss, email.id, { name: "New Person" });
    expect(await db.lead.findUniqueOrThrow({ where: { id: lead.id } })).toMatchObject({ email: "new@buyer.test", source: "Email" });
    await expect(leadFromEmail(db, boss, email.id, { name: "New Person" })).rejects.toThrow(/already in the CRM/);
    mail.deliver(rawEmail({ from: "new@buyer.test", subject: "Again", text: "Hello" }));
    await check();
    const again = (await listInbox(db)).find((item) => item.subject === "Again")!;
    await expect(leadFromEmail(db, boss, again.id, { name: "New Person" })).rejects.toMatchObject({ code: "duplicate" });
  });
});

describe("replies", () => {
  async function received() {
    await setInboxReading(db, boss, true);
    mail.deliver(rawEmail({ from: '"Asha O" <asha@client.test>', subject: "A call?", text: "Can we talk?", id: "one@client.test" }));
    await check();
    const [email] = await listInbox(db);
    return { email, draft: await db.emailDraft.findFirstOrThrow({ where: { inReplyToId: email.id } }) };
  }
  const edit = (draft: { version: number; to: string[]; subject: string }, more: object = {}) => ({ version: draft.version, to: draft.to, cc: [], subject: draft.subject, body: "Hello Asha,\n\nYes, let us talk.", attachments: [], ...more });

  it("goes out once, in the company's template, after a person approves the version they read", async () => {
    const { email, draft } = await received();
    expect(draft).toMatchObject({ byAgent: true, to: ["asha@client.test"], subject: "Re: A call?", status: "DRAFT" });
    const file = await uploadDocument(db, boss, { filename: "profile.pdf", bytes: new Uint8Array(makePdf(["Profile"])), title: "Company profile" });
    await expect(approveAndSend(db, sales, draft.id, 1)).rejects.toMatchObject({ code: "forbidden" });
    const { version } = await saveEmailDraft(db, founder, draft.id, edit(draft, { cc: ["team@client.test"], attachments: [{ kind: "document", id: file.id }] }));
    await expect(approveAndSend(db, founder, draft.id, 1)).rejects.toThrow(/changed after you opened it/);
    const tries = await Promise.allSettled([approveAndSend(db, founder, draft.id, version), approveAndSend(db, boss, draft.id, version)]);
    expect(tries.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0]).toMatchObject({ from: "info@notify.test", to: ["asha@client.test", "team@client.test"] });
    const parsed = await simpleParser(mail.sent[0].raw);
    expect(parsed).toMatchObject({ subject: "Re: A call?", inReplyTo: "<one@client.test>" });
    expect(parsed.from?.text).toBe('"Notify Labs" <info@notify.test>');
    for (const words of ["Yes, let us talk.", "Kind regards,", "Notify Labs Limited", "> Can we talk?"]) expect(parsed.text).toContain(words);
    expect(parsed.attachments.map((a) => a.filename).sort()).toEqual(["Company profile.pdf", "signature.jpg"]);
    expect(mail.copies).toHaveLength(1);
    expect(mail.copies[0]).toContain("Subject: Re: A call?");
    expect(await db.emailDraft.findUniqueOrThrow({ where: { id: draft.id } })).toMatchObject({ status: "SENT" });
    expect((await db.inboxEmail.findUniqueOrThrow({ where: { id: email.id } })).handledAt).toBeTruthy();
    expect(await db.auditLog.count({ where: { action: "email.send" } })).toBe(1);
  });

  it("is refused while something is left to fill in, and when two people edit it", async () => {
    const { draft } = await received();
    const { version } = await saveEmailDraft(db, founder, draft.id, edit(draft, { body: "Hello, [CHECK: price]" }));
    await expect(approveAndSend(db, founder, draft.id, version)).rejects.toThrow(/CHECK/);
    await expect(saveEmailDraft(db, boss, draft.id, edit(draft))).rejects.toThrow(/Someone else changed/);
    await expect(saveAgentReply(db, boss, { emailId: draft.inReplyToId!, body: "Mine now" })).rejects.toThrow(/already writing/);
    expect(await startDraft(db, boss, { inReplyToId: draft.inReplyToId! })).toEqual({ id: draft.id });
    await discardDraft(db, boss, draft.id);
    await expect(approveAndSend(db, founder, draft.id, version)).rejects.toMatchObject({ code: "not_found" });
    expect(mail.sent).toHaveLength(0);
  });

  it("can be tried again after a clear refusal, but not when it may have gone", async () => {
    const { draft } = await received();
    const { version } = await saveEmailDraft(db, founder, draft.id, edit(draft));
    mail.state.refuse = "recipient";
    await expect(approveAndSend(db, founder, draft.id, version)).rejects.toThrow(/refused it/);
    expect((await getDraft(db, draft.id)).status).toBe("DRAFT");
    mail.state.refuse = "silent";
    await expect(approveAndSend(db, founder, draft.id, version)).rejects.toThrow(/may have gone/);
    expect((await getDraft(db, draft.id)).status).toBe("UNCERTAIN");
    mail.state.refuse = "";
    await expect(approveAndSend(db, founder, draft.id, version)).rejects.toMatchObject({ code: "conflict" });
    await settleUncertain(db, founder, draft.id, true);
    expect((await getDraft(db, draft.id)).status).toBe("SENT");
  });

  it("never carries HR or confidential files, even if they became so after being attached", async () => {
    const pdf = () => ({ filename: "x.pdf", bytes: new Uint8Array(makePdf(["X"])) });
    const hr = await uploadDocument(db, boss, { ...pdf(), title: "Contract", isHr: true });
    const secret = await uploadDocument(db, boss, { ...pdf(), title: "ID copy", confidential: true });
    const open = await uploadDocument(db, boss, { ...pdf(), title: "Open" });
    expect((await attachable(db, boss)).map((item) => item.name)).toEqual(["Open"]);
    const { id } = await startDraft(db, boss, {});
    const draft = edit({ version: 1, to: ["a@x.test"], subject: "Files" });
    for (const file of [hr, secret]) await expect(saveEmailDraft(db, boss, id, { ...draft, attachments: [{ kind: "document", id: file.id }] })).rejects.toMatchObject({ code: "conflict" });
    const { version } = await saveEmailDraft(db, boss, id, { ...draft, attachments: [{ kind: "document", id: open.id }] });
    await db.$executeRaw`UPDATE "Document" SET "confidential" = true WHERE "id" = ${open.id}::uuid`;
    await expect(approveAndSend(db, boss, id, version)).rejects.toThrow(/cannot be emailed/);
    expect(mail.sent).toHaveLength(0);
  });

  it("agents have no tool that sends", () => {
    expect(findTool("send_email")).toBeUndefined();
    expect(findTool("save_email_reply")).toMatchObject({ level: 2, permission: "email.write" });
  });
});

describe("the template", () => {
  it("uses the logo by default, takes the company's own picture, and refuses anything that is not one", async () => {
    expect(await emailTemplate(db)).toEqual(DEFAULT_TEMPLATE);
    await expect(saveTemplatePicture(db, boss, new TextEncoder().encode("<svg onload=alert(1)>"))).rejects.toThrow(/PNG or JPEG/);
    await expect(saveTemplateText(db, boss, { signOff: "Best,", details: "Us", picture: "own" })).rejects.toThrow(/Upload your picture/);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    await saveTemplatePicture(db, boss, png);
    await saveTemplateText(db, boss, { signOff: "Best,", details: "Us & <them>", picture: "own" });
    expect(await emailTemplate(db)).toMatchObject({ signOff: "Best,", picture: "own", own: { type: "image/png" } });
  });

  it("lets a person change a group and link by hand", async () => {
    await setInboxReading(db, boss, true);
    mail.deliver(rawEmail({ from: "a@x.test", subject: "One", text: "salary" }));
    await check();
    const [email] = await listInbox(db);
    await updateInboxEmail(db, boss, email.id, { priority: "INFO", handled: true });
    expect(await listInbox(db)).toEqual([]);
    expect(await listInbox(db, { handled: true })).toMatchObject([{ priority: "INFO" }]);
  });
});
