import { spawnSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { endSession, setLeadDepartments, startSession, teamActivity, touchSession } from "../../packages/services/src/activity";
import { runAgent } from "../../packages/services/src/agent-runner";
import { createOrganisation } from "../../packages/services/src/crm";
import { addVersion, getDocument, listDocuments, setApprovedForAi, uploadDocument } from "../../packages/services/src/documents";
import { listDrafts, startDraft } from "../../packages/services/src/email-drafts";
import { applicationEmails, checkInbox, inboxStatus, listInbox, setInboxReading } from "../../packages/services/src/email-inbox";
import { fundingOverview, listFunding } from "../../packages/services/src/fundraising";
import { fundraisingDailyCheck, weeklySearch } from "../../packages/services/src/fundraising-planning";
import { googleFormSignature, handleGoogleForm, makeGoogleFormKey } from "../../packages/services/src/google-form";
import { employeeChecklists, listAssets, openChecklists } from "../../packages/services/src/hr-onboarding";
import { listUsers, loadSessionUser, setUserStatus } from "../../packages/services/src/identity";
import { createEmployee } from "../../packages/services/src/people";
import { dealChecklist, listPlaybooks } from "../../packages/services/src/playbooks";
import { createTask, updateTask } from "../../packages/services/src/projects";
import { saveIntegrationValues } from "../../packages/services/src/integration-config";
import { addDevice, listDevices, makePushKeys, pushPublicKey, resumeDevice, sendPushNotifications } from "../../packages/services/src/push";
import { removeSessionDevices } from "../../packages/services/src/push-devices";
import { databaseReady, forgetReadiness } from "../../packages/services/src/readiness";
import { navCounts } from "../../packages/services/src/nav-counts";
import { createOpportunity } from "../../packages/services/src/sales";
import { getPreferences, setPreferences } from "../../packages/services/src/preferences";
import { sekaniCheckIn } from "../../packages/services/src/sekani";
import { businessPulse, listSekaniMessages, nudgePerson } from "../../packages/services/src/sekani-monitor";
import { runDueSekaniCheck } from "../../packages/services/src/sekani-schedule";
import { applyRetention, updateRetentionPolicy } from "../../packages/services/src/settings";
import { teamBoard } from "../../packages/services/src/team-board";
import { BEFORE_FEATURE_UPDATE, schemaUpTo } from "../../scripts/migrations-up-to";
import { assertTestDatabase, makeUser, resetDatabase } from "../support/db";
import { makePdf } from "../support/files";
import { formResponse } from "../support/google-form";

// The code goes live before its migrations are run, so everything that worked must keep working on the older database.
const NAME = "notify_test_behind";
const admin = new PrismaClient();
const url = new URL(process.env.DATABASE_URL!);
url.pathname = `/${NAME}`;
const db = new PrismaClient({ datasourceUrl: url.toString() });

const migrate = (schema: string) => {
  const result = spawnSync(`npx prisma migrate deploy --schema "${schema}"`, { shell: true, encoding: "utf8", env: { ...process.env, DATABASE_URL: url.toString(), DIRECT_URL: url.toString() } });
  if (result.status !== 0) throw new Error(result.stderr);
};
const file = () => ({ filename: "note.pdf", bytes: new Uint8Array(makePdf(["A note"])) });
type Actor = NonNullable<Awaited<ReturnType<typeof loadSessionUser>>>;
let boss: Actor, member: Actor;

beforeAll(async () => {
  assertTestDatabase();
  await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${NAME}" WITH (FORCE)`);
  await admin.$executeRawUnsafe(`CREATE DATABASE "${NAME}"`);
  migrate(schemaUpTo(BEFORE_FEATURE_UPDATE));
  forgetReadiness();
  await resetDatabase(db);
  const load = async (email: string, roles: string[]) => { const user = await makeUser(db, email, roles); return (await loadSessionUser(db, user.id, user.sessionVersion))!; };
  boss = await load("boss@example.test", ["SUPER_ADMIN"]);
  member = await load("member@example.test", ["PROJECT_MANAGER"]);
}, 180_000);
afterAll(async () => {
  forgetReadiness();
  await db.$disconnect();
  await admin.$disconnect();
});

describe("before the database update", () => {
  it("still signs people in and out, without recording it", async () => {
    expect(await databaseReady(db, "activity")).toBe(false);
    expect(await startSession(db, boss.id)).toBeUndefined();
    await touchSession(db, boss.id, boss.id);
    await endSession(db, boss.id);
    expect(await teamActivity(db)).toMatchObject({ sessions: [], people: [{ active: false }, { active: false }] });
    expect((await listUsers(db)).every((user) => user.leadsDepartments.length === 0)).toBe(true);
  });

  it("still completes tasks and tells directors", async () => {
    const task = await createTask(db, member, { title: "Call the bank" });
    await updateTask(db, member, task.id, { status: "DONE" });
    expect(await db.notification.count({ where: { userId: boss.id, title: "Task completed" } })).toBe(1);
  });

  it("still stores, versions and approves documents, and refuses a confidential one", async () => {
    const document = await uploadDocument(db, boss, { ...file(), title: "Profile" });
    await addVersion(db, boss, document.id, file());
    await setApprovedForAi(db, boss, document.id, true);
    expect(await getDocument(db, boss, document.id)).toMatchObject({ title: "Profile", confidential: false, approvedForAi: true });
    await expect(uploadDocument(db, boss, { ...file(), confidential: true })).rejects.toMatchObject({ code: "database_update_needed" });
    expect(await listDocuments(db, boss)).toHaveLength(1);
  });

  it("takes Google Form responses, which need no database update", async () => {
    const { key } = await makeGoogleFormKey(db, boss);
    const send = (person?: { more: string }) => { const body = JSON.stringify(formResponse("behind", person)); return handleGoogleForm(db, body, googleFormSignature(body, key)); };
    expect([await send(), await send(), await send({ more: "Changed" })]).toEqual([{ status: "created" }, { status: "duplicate" }, { status: "updated" }]);
    expect(await db.lead.count()).toBe(1);
    expect(await db.notification.count({ where: { userId: boss.id, title: "New lead" } })).toBe(1);
  });

  it("still saves notifications, signs out and suspends people, and sends nothing to phones", async () => {
    await expect(makePushKeys(db, boss)).rejects.toMatchObject({ code: "database_update_needed" });
    // Even with a key already in place.
    await saveIntegrationValues(db, boss, { VAPID_PRIVATE_KEY: "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE" });
    const serverKey = pushPublicKey()!;
    expect(serverKey).toBeTruthy();
    const other = await makeUser(db, "leaver@example.test", ["TEAM_MEMBER"]);
    const before = await db.notification.count();
    const task = await createTask(db, member, { title: "Post the letter" });
    await updateTask(db, member, task.id, { status: "DONE" });
    expect(await db.notification.count()).toBe(before + 1);
    expect(await sendPushNotifications(db, { send: async () => { throw new Error("Nothing may be sent"); } })).toEqual({ sent: 0, removed: 0, failed: 0 });
    expect(await listDevices(db, boss.id)).toMatchObject({ ready: false, devices: [] });
    const phone = { endpoint: "https://fcm.googleapis.com/fcm/send/x", keys: { p256dh: "x", auth: "x" }, serverKey, userAgent: "" };
    await expect(addDevice(db, { id: boss.id }, phone)).rejects.toMatchObject({ code: "database_update_needed" });
    expect(await resumeDevice(db, { id: boss.id }, phone.endpoint)).toEqual({ on: false, keep: true });
    await removeSessionDevices(db, boss.id, boss.id);
    await setUserStatus(db, boss, other.id, "SUSPENDED");
    expect((await db.user.findUniqueOrThrow({ where: { id: other.id } })).status).toBe("SUSPENDED");
  });

  it("opens every new screen empty and refuses to save", async () => {
    const employee = await createEmployee(db, boss, { fullName: "Ann Test" });
    const organisation = await createOrganisation(db, boss, { name: "Old Ltd" });
    const deal = await createOpportunity(db, boss, { organisationId: organisation.id, title: "Site", value: "1000.00" });
    expect(await openChecklists(db, boss)).toEqual([]);
    expect(await employeeChecklists(db, boss, employee.id)).toEqual({ items: [], assets: [] });
    expect(await listAssets(db, boss)).toEqual([]);
    expect(await listPlaybooks(db, boss)).toEqual([]);
    expect(await dealChecklist(db, boss, deal.id)).toBeNull();
    expect(await listFunding(db)).toEqual([]);
    expect(await fundingOverview(db)).toMatchObject({ raised: "0.00", open: 0 });
    expect((await teamBoard(db, boss, "fundraising")).stats).toMatchObject({ working: 0, inFlight: 0 });
    await fundraisingDailyCheck(db);
    expect(await weeklySearch(db)).toMatchObject({ searched: false });
    await expect(setLeadDepartments(db, boss.id, member.id, ["FINANCE"])).rejects.toMatchObject({ code: "database_update_needed" });
    await expect(runAgent(db, boss, { agentKey: "opportunity-scout", message: "Search" })).rejects.toMatchObject({ code: "database_update_needed" });
  });

  it("shows an empty inbox, never opens the mailbox, and starts no email", async () => {
    const mailbox = async () => { throw new Error("The mailbox may not be opened"); };
    expect(await checkInbox(db, { force: true, mailbox })).toEqual({ ran: false, received: 0, sorted: 0 });
    expect(await inboxStatus(db)).toMatchObject({ on: false, ready: false });
    expect([await listInbox(db), await listDrafts(db, false), await applicationEmails(db, boss.id)]).toEqual([[], [], []]);
    expect((await navCounts(db, boss)).email).toBe(0);
    await expect(setInboxReading(db, boss, true)).rejects.toMatchObject({ code: "database_update_needed" });
    await expect(startDraft(db, boss, {})).rejects.toMatchObject({ code: "database_update_needed" });
  });

  it("still lets Sekani judge the business, and sends nothing", async () => {
    await createTask(db, boss, { title: "Late", assigneeId: member.id, dueDate: new Date(Date.now() - 5 * 86_400_000) });
    const pulse = await businessPulse(db, boss);
    expect(pulse).toMatchObject({ ready: false, addressAs: null });
    expect(pulse.people?.find((person) => person.id === member.id)).toMatchObject({ overdue: 1, messagedToday: false });
    expect(await sekaniCheckIn(db, boss)).toBeTruthy();
    expect(await listSekaniMessages(db, boss.id)).toEqual([]);
    // 08:05 in Nairobi on a Tuesday, when a check is due.
    expect(await runDueSekaniCheck(db, new Date("2026-12-29T05:05:00Z"))).toEqual({ ran: false });
    expect(await db.workflowRun.count({ where: { type: "sekani_check" } })).toBe(0);
    await expect(nudgePerson(db, boss, member.id)).rejects.toMatchObject({ code: "database_update_needed" });
    expect(await setPreferences(db, boss.id, { emailNotifications: false })).toEqual({ emailNotifications: false, addressAs: null });
    await expect(setPreferences(db, boss.id, { addressAs: "SIR" })).rejects.toMatchObject({ code: "database_update_needed" });
    await updateRetentionPolicy(db, boss, { readNotificationsDays: 30 });
    expect((await applyRetention(db)).notificationsDeleted).toBe(0);
  });

  it("switches everything on once the update has run", async () => {
    migrate("prisma/schema.prisma");
    // Missing parts are looked for again after 30 seconds.
    expect(await databaseReady(db, "activity", Date.now() + 31_000)).toBe(true);
    for (const feature of ["hr", "playbooks", "fundraising", "sekani", "push", "email", "safety"] as const) expect(await databaseReady(db, feature)).toBe(true);
    expect(await startSession(db, boss.id)).toBeTruthy();
    expect((await listPlaybooks(db, boss)).length).toBeGreaterThan(0);
    await setLeadDepartments(db, boss.id, member.id, ["PROJECT_MANAGER"]);
    expect((await listUsers(db)).find((user) => user.id === member.id)?.leadsDepartments).toEqual(["PROJECT_MANAGER"]);
    expect(await setPreferences(db, boss.id, { addressAs: "MISS" })).toMatchObject({ addressAs: "MISS" });
    expect(await getPreferences(db, boss.id)).toMatchObject({ addressAs: "MISS" });
    await nudgePerson(db, boss, member.id);
    expect(await listSekaniMessages(db, member.id)).toHaveLength(1);
    const secret = await uploadDocument(db, boss, { ...file(), title: "ID", confidential: true });
    expect(await getDocument(db, boss, secret.id)).toMatchObject({ confidential: true });
    await expect(setApprovedForAi(db, boss, secret.id, true)).rejects.toMatchObject({ code: "conflict" });
  }, 120_000);
});
