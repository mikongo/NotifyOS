import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { convertLead, createContact, createLead, createOrganisation } from "../../packages/services/src/crm";
import { googleFormSignature, googleFormStatus, handleGoogleForm, makeGoogleFormKey, turnOffGoogleForm, FORM_SOURCE } from "../../packages/services/src/google-form";
import { authenticateCredentials, loadSessionUser } from "../../packages/services/src/identity";
import { resetConfigCache } from "../../packages/services/src/integration-config";
import { GOOGLE_FORM_EMAIL } from "../../packages/services/src/service-accounts";
import { assertTestDatabase, makeUser, resetDatabase } from "../support/db";
import { formResponse } from "../support/google-form";

const prisma = new PrismaClient();
type Actor = NonNullable<Awaited<ReturnType<typeof loadSessionUser>>>;
let admin: Actor, sales: Actor, hr: Actor;
let key: string;

const load = async (email: string, roles: string[]) => { const user = await makeUser(prisma, email, roles); return (await loadSessionUser(prisma, user.id, user.sessionVersion))!; };
const deliver = (message: unknown, secret = key) => { const body = JSON.stringify(message); return handleGoogleForm(prisma, body, googleFormSignature(body, secret)); };
const told = (user: Actor) => prisma.notification.count({ where: { userId: user.id } });

beforeAll(() => assertTestDatabase());
afterAll(() => prisma.$disconnect());
beforeEach(async () => {
  await resetDatabase(prisma);
  resetConfigCache();
  admin = await load("admin@example.test", ["SUPER_ADMIN"]);
  sales = await load("sales@example.test", ["BUSINESS_DEVELOPMENT"]);
  hr = await load("hr@example.test", ["HR"]);
  key = (await makeGoogleFormKey(prisma, admin)).key;
});

describe("a signed response", () => {
  it("makes one lead with the answers, a first-contact task, and tells the CRM people only", async () => {
    expect(await deliver(formResponse("r1"))).toEqual({ status: "created" });
    const lead = await prisma.lead.findFirstOrThrow({ include: { activities: { orderBy: { type: "asc" } } } });
    expect(lead).toMatchObject({ name: "Achieng Sample", email: "achieng@example.test", phoneKey: "254712345678", source: FORM_SOURCE, status: "NEW", ownerId: null });
    expect(lead.notes).toContain("Interested in: Learn AI, Automation, Wants an agent or AI solution built");
    const [note, task] = lead.activities.sort((a) => (a.type === "NOTE" ? -1 : 1));
    expect(note.body).toContain("Bookings 🌍");
    expect(note.body).toContain("10:30");
    expect(task).toMatchObject({ type: "TASK", subject: "First contact with Achieng Sample" });
    expect([await told(admin), await told(sales), await told(hr)]).toEqual([1, 1, 0]);
    expect(await prisma.workflowRun.findFirst()).toMatchObject({ type: "new_lead", status: "SUCCEEDED" });
  });

  it("does nothing on a repeat, even when copies arrive together", async () => {
    const results = await Promise.all([1, 2, 3].map(() => deliver(formResponse("r1"))));
    expect(results.map((r) => r.status).sort()).toEqual(["created", "duplicate", "duplicate"]);
    expect(await deliver(formResponse("r1"))).toEqual({ status: "duplicate" });
    expect(await prisma.lead.count()).toBe(1);
    expect(await told(sales)).toBe(1);
  });

  it("makes one lead when a new person sends two responses at once", async () => {
    await Promise.all([deliver(formResponse("r1")), deliver(formResponse("r2"))]);
    expect(await prisma.lead.count()).toBe(1);
    expect(await prisma.activity.count({ where: { subject: { contains: "Google Form response" } } })).toBe(2);
  });

  it("follows an edited response to the same lead, even with a new email", async () => {
    await deliver(formResponse("r1"));
    const edited = formResponse("r1", { email: "new@example.test", phone: "0799 000 111" });
    expect(await deliver(edited)).toEqual({ status: "updated" });
    expect(await deliver(edited)).toEqual({ status: "duplicate" });
    expect(await prisma.lead.findMany()).toMatchObject([{ email: "achieng@example.test" }]);
    expect((await prisma.activity.findFirstOrThrow({ where: { subject: { startsWith: "Changed" } } })).body).toContain("new@example.test");
  });
});

describe("someone already in the CRM", () => {
  it("adds a follow-up to an open lead, changes nothing on it, and tells its owner", async () => {
    const lead = await createLead(prisma, sales, { name: "A. Sample", phone: "+254712345678", notes: "Met at an event", source: "Event" });
    expect(await deliver(formResponse("r1"))).toEqual({ status: "matched" });
    expect(await prisma.lead.findMany()).toEqual([lead]);
    expect(await prisma.activity.findFirstOrThrow({ where: { leadId: lead.id } })).toMatchObject({ type: "TASK", completedAt: null });
    expect([await told(sales), await told(admin)]).toEqual([1, 0]);
  });

  it("adds a follow-up to a contact and its organisation", async () => {
    const organisation = await createOrganisation(prisma, sales, { name: "Sample Ltd" });
    const contact = await createContact(prisma, sales, { organisationId: organisation.id, name: "Achieng", email: "achieng@example.test" });
    expect(await deliver(formResponse("r1"))).toEqual({ status: "matched" });
    expect(await prisma.lead.count()).toBe(0);
    expect(await prisma.contact.findFirstOrThrow()).toEqual(contact);
    expect(await prisma.activity.findFirstOrThrow()).toMatchObject({ contactId: contact.id, organisationId: organisation.id });
    expect((await prisma.notification.findFirstOrThrow({ where: { userId: sales.id } })).href).toBe(`/crm/organisations/${organisation.id}`);
  });

  it("makes a new lead for a colleague, and says which company it may be", async () => {
    await createOrganisation(prisma, sales, { name: "Sample Ltd", domain: "example.test" });
    expect(await deliver(formResponse("r1"))).toEqual({ status: "created" });
    expect((await prisma.activity.findFirstOrThrow({ where: { type: "NOTE" } })).body).toContain("May belong to Sample Ltd: same domain");
  });

  it("puts a later edit on the deal of a lead converted since", async () => {
    await deliver(formResponse("r1"));
    const lead = await prisma.lead.findFirstOrThrow();
    const made = await convertLead(prisma, sales, lead.id, { organisationName: "Achieng Co", title: "Agent", value: "1000" });
    expect(await deliver(formResponse("r1", { more: "Something else" }))).toEqual({ status: "updated" });
    expect(await prisma.activity.findFirstOrThrow({ where: { subject: { startsWith: "Changed" } } })).toMatchObject({ leadId: lead.id, ...made });
  });
});

describe("refusals", () => {
  it("refuses a wrong, missing or altered signature and saves nothing", async () => {
    const body = JSON.stringify(formResponse("r1"));
    await expect(deliver(formResponse("r1"), "x".repeat(40))).rejects.toMatchObject({ status: 401 });
    for (const signature of [null, "", "é".repeat(32)]) await expect(handleGoogleForm(prisma, body, signature)).rejects.toMatchObject({ status: 401 });
    await expect(handleGoogleForm(prisma, body.replace("Achieng", "Mallory"), googleFormSignature(body, key))).rejects.toMatchObject({ status: 401 });
    expect([await prisma.lead.count(), await prisma.webhookEvent.count()]).toEqual([0, 0]);
  });

  it("refuses a malformed message, and a test saves nothing", async () => {
    await expect(deliver({ type: "response", responseId: "r1", answers: [] })).rejects.toThrow();
    await expect(deliver({ type: "response", responseId: "../../x", answers: formResponse("r").answers })).rejects.toThrow();
    await expect(handleGoogleForm(prisma, "{", googleFormSignature("{", key))).rejects.toMatchObject({ status: 400 });
    expect(await deliver({ type: "test" })).toEqual({ status: "test" });
    expect(await prisma.lead.count()).toBe(0);
  });

  it("is off without a key, and a replaced key stops working", async () => {
    const old = key;
    key = (await makeGoogleFormKey(prisma, admin)).key;
    await expect(deliver(formResponse("r1"), old)).rejects.toMatchObject({ status: 401 });
    expect(await googleFormStatus(prisma)).toMatchObject({ on: true, received: 0 });
    await turnOffGoogleForm(prisma, admin);
    expect((await googleFormStatus(prisma)).on).toBe(false);
    await expect(deliver(formResponse("r1"))).rejects.toMatchObject({ status: 503 });
  });

  it("stores the key encrypted, and nobody can sign in as the form", async () => {
    expect((await prisma.companySetting.findUniqueOrThrow({ where: { key: "integration.GOOGLE_FORM_SECRET" } })).value).not.toContain(key);
    expect(JSON.stringify(await prisma.auditLog.findMany())).not.toContain(key);
    await deliver(formResponse("r1"));
    expect(await prisma.userRole.count({ where: { user: { email: GOOGLE_FORM_EMAIL } } })).toBe(0);
    await expect(authenticateCredentials(prisma, { email: GOOGLE_FORM_EMAIL, password: "anything-at-all-here", ip: "test" })).rejects.toThrow("invalid");
  });
});
