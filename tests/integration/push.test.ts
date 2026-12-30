import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { changeOwnPassword, hashPassword, loadSessionUser, setUserStatus } from "../../packages/services/src/identity";
import { resetConfigCache } from "../../packages/services/src/integration-config";
import { countingNotifications, notify, openNotification } from "../../packages/services/src/notifications";
import { addDevice, listDevices, makePushKeys, pushPublicKey, pushStatus, removeDevice, resumeDevice, sendPush, sendPushNotifications, sendTestPush, turnOffPush, type PushMessage, type PushOutcome, type PushSender } from "../../packages/services/src/push";
import { removeSessionDevices } from "../../packages/services/src/push-devices";
import { encryptSecret } from "../../packages/services/src/secrets";
import { makeUser, resetDatabase } from "../support/db";
import { fakeBrowser } from "../support/push";

const db = new PrismaClient();
const PASSWORD = "correct-horse-battery";
const ANDROID = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
type Actor = NonNullable<Awaited<ReturnType<typeof loadSessionUser>>>;
let admin: Actor, ann: Actor, ben: Actor;
let passwordHash: string;

/** Records what would have reached each address. */
function recorder(answer: (endpoint: string) => PushOutcome | Promise<PushOutcome> = () => "sent") {
  const sent: { endpoint: string; message: PushMessage }[] = [];
  const send: PushSender = async (subscription, message) => { sent.push({ endpoint: subscription.endpoint, message }); return answer(subscription.endpoint); };
  return { sent, send };
}
const turnOn = (user: { id: string }, name: string, sessionId?: string) => addDevice(db, { id: user.id, sessionId }, { ...fakeBrowser(name).subscription, serverKey: pushPublicKey()!, userAgent: ANDROID });
const address = (name: string) => `https://fcm.googleapis.com/fcm/send/${name}`;

beforeAll(async () => { passwordHash = await hashPassword(PASSWORD); });
beforeEach(async () => {
  await resetDatabase(db);
  resetConfigCache();
  const load = async (email: string, roles: string[]) => { const user = await makeUser(db, email, roles, { passwordHash }); return (await loadSessionUser(db, user.id, user.sessionVersion))!; };
  admin = await load("admin@example.test", ["SUPER_ADMIN"]);
  ann = await load("ann@example.test", ["TEAM_MEMBER"]);
  ben = await load("ben@example.test", ["TEAM_MEMBER"]);
  await makePushKeys(db, admin);
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
afterAll(async () => { resetConfigCache(); await db.$disconnect(); });

describe("the key and stored devices", () => {
  it("keeps the private key encrypted, and returns it to nobody", async () => {
    const row = await db.companySetting.findUniqueOrThrow({ where: { key: "integration.VAPID_PRIVATE_KEY" } });
    expect(row.value).not.toMatch(/^[\w-]{43}$/);
    expect(await makePushKeys(db, admin)).toEqual({ on: true, onServer: false, devices: 0 });
  });

  it("stores addresses and keys encrypted, and never lists them", async () => {
    const browser = fakeBrowser("secret-address");
    await addDevice(db, ann, { ...browser.subscription, serverKey: pushPublicKey()!, userAgent: ANDROID });
    const stored = JSON.stringify(await db.pushDevice.findMany());
    const listed = JSON.stringify(await listDevices(db, ann.id));
    for (const secret of ["secret-address", browser.subscription.keys.auth, browser.subscription.keys.p256dh]) {
      expect(stored).not.toContain(secret);
      expect(listed).not.toContain(secret);
    }
    expect((await listDevices(db, ann.id)).devices).toMatchObject([{ label: "Android phone, Chrome" }]);
  });

  it("drops every device when the key is replaced or turned off", async () => {
    await turnOn(ann, "a");
    await makePushKeys(db, admin);
    expect(await db.pushDevice.count()).toBe(0);
    await turnOn(ann, "a");
    expect(await pushStatus(db)).toMatchObject({ devices: 1 });
    await turnOffPush(db, admin);
    expect(await db.pushDevice.count()).toBe(0);
    expect(await listDevices(db, ann.id)).toMatchObject({ publicKey: null });
  });

  it("refuses an address that is not a push service, and one made with another key", async () => {
    const good = { ...fakeBrowser().subscription, serverKey: pushPublicKey()!, userAgent: "" };
    await expect(addDevice(db, ann, { ...good, endpoint: "https://169.254.169.254/latest" })).rejects.toMatchObject({ code: "bad_request" });
    await expect(addDevice(db, ann, { ...good, serverKey: "old" })).rejects.toMatchObject({ code: "conflict" });
  });

  it("keeps the ten newest devices", async () => {
    for (let i = 0; i < 11; i++) await turnOn(ann, `d${i}`);
    expect(await db.pushDevice.count({ where: { userId: ann.id } })).toBe(10);
  });
});

describe("sending", () => {
  it("reaches each of the person's devices once, however many runs overlap, and nobody else's", async () => {
    await turnOn(ann, "phone");
    await turnOn(ann, "laptop");
    await turnOn(ben, "other");
    for (let i = 0; i < 5; i++) await notify(db, { userId: ann.id, title: `Note ${i}`, href: "/tasks" });
    const { sent, send } = recorder();
    await Promise.all([1, 2, 3, 4].map(() => sendPushNotifications(db, { send })));
    await sendPushNotifications(db, { send });
    expect(sent).toHaveLength(10);
    expect(new Set(sent.map((s) => s.endpoint + s.message.tag)).size).toBe(10);
    expect(sent.filter((s) => s.endpoint === address("other"))).toHaveLength(0);
    expect((await listDevices(db, ann.id)).devices.every((d) => d.lastSentAt)).toBe(true);
  });

  it("works through more than one batch", async () => {
    await turnOn(ann, "phone");
    for (let i = 0; i < 45; i++) await notify(db, { userId: ann.id, title: `Note ${i}` });
    expect(await sendPushNotifications(db, recorder())).toEqual({ sent: 45, removed: 0, failed: 0 });
  });

  it("leaves out what is read, old, from before the device, or undone", async () => {
    await notify(db, { userId: ann.id, title: "Before the device" });
    await turnOn(ann, "phone");
    await notify(db, { userId: ann.id, title: "Read" });
    await db.notification.updateMany({ where: { title: "Read" }, data: { readAt: new Date() } });
    await db.pushDevice.updateMany({ data: { createdAt: new Date(Date.now() - 5 * 86_400_000) } });
    await db.notification.updateMany({ where: { title: "Before the device" }, data: { createdAt: new Date(Date.now() - 6 * 86_400_000) } });
    await db.notification.create({ data: { userId: ann.id, title: "Two days old", createdAt: new Date(Date.now() - 2 * 86_400_000) } });
    await db.$transaction(async (tx) => { await notify(tx, { userId: ann.id, title: "Undone" }); throw new Error("stop"); }).catch(() => {});
    expect(await sendPushNotifications(db, recorder())).toMatchObject({ sent: 0 });
  });

  it("never shows what the notification says", async () => {
    await turnOn(ann, "phone");
    const secret = { title: "Salary change for Jane", body: "KES 250,000 to Jane Doe", href: "/people/employees/jane-id" };
    await notify(db, { userId: ann.id, ...secret });
    await notify(db, { userId: ann.id, title: "A payment needs review", body: "KES 90,000", href: "/finance/invoices/inv-1" });
    const { sent, send } = recorder();
    await sendPushNotifications(db, { send });
    expect(sent).toHaveLength(2);
    expect(JSON.stringify(sent)).not.toMatch(/Jane|jane|Salary|KES|payment|people|finance|inv-1/);
  });

  it("removes a device that is gone, tries a busy one later, and does not repeat a failure", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const name of ["gone", "busy", "broken"]) await turnOn(ann, name);
    await notify(db, { userId: ann.id, title: "Hello" });
    const first = recorder((endpoint) => { if (endpoint === address("broken")) throw new TypeError("network"); return endpoint === address("gone") ? "gone" : "busy"; });
    expect(await sendPushNotifications(db, first)).toEqual({ sent: 0, removed: 1, failed: 2 });
    expect(first.sent).toHaveLength(3);
    const second = recorder();
    await sendPushNotifications(db, second);
    expect(second.sent.map((s) => s.endpoint)).toEqual([address("busy")]);
    expect(await db.pushDevice.count()).toBe(2);
    expect(await db.notification.count()).toBe(1);
  });

  it("counts what was notified, so a request knows whether to send", async () => {
    const counter = { created: 0 };
    await countingNotifications(counter, () => db.$transaction((tx) => notify(tx, { userId: ann.id, title: "Hello" })));
    await notify(db, { userId: ann.id, title: "Outside" });
    expect(counter.created).toBe(1);
  });
});

describe("whose device it is", () => {
  const hello = () => notify(db, { userId: ann.id, title: "Hello" });

  it("stops at sign-out, for that device only", async () => {
    const [here, there] = await Promise.all([1, 2].map(() => db.userSession.create({ data: { userId: ann.id } })));
    await turnOn(ann, "here", here.id);
    await turnOn(ann, "there", there.id);
    await removeSessionDevices(db, ann.id, here.id);
    await hello();
    const { sent, send } = recorder();
    await sendPushNotifications(db, { send });
    expect(sent.map((s) => s.endpoint)).toEqual([address("there")]);
  });

  it("forgets every device on suspension", async () => {
    await turnOn(ann, "phone");
    await setUserStatus(db, admin, ann.id, "SUSPENDED");
    expect(await db.pushDevice.count()).toBe(0);
  });

  it("goes quiet when a password change ends every session, and resumes after signing in again there", async () => {
    await turnOn(ann, "phone");
    await changeOwnPassword(db, ann.id, { currentPassword: PASSWORD, newPassword: "another-long-password" });
    await hello();
    expect(await sendPushNotifications(db, recorder())).toMatchObject({ sent: 0 });
    expect((await listDevices(db, ann.id)).devices).toEqual([]);
    expect(await resumeDevice(db, ann, address("phone"))).toEqual({ on: true, keep: true });
    expect(await sendPushNotifications(db, recorder())).toMatchObject({ sent: 1 });
  });

  it("never carries on for the next person on a shared phone", async () => {
    await turnOn(ann, "shared");
    expect(await resumeDevice(db, ben, address("shared"))).toEqual({ on: false, keep: false });
    await hello();
    expect(await sendPushNotifications(db, recorder())).toMatchObject({ sent: 0 });
    // Turning it on themselves makes it theirs alone.
    await turnOn(ann, "shared");
    await turnOn(ben, "shared");
    expect(await db.pushDevice.findMany({ select: { userId: true } })).toEqual([{ userId: ben.id }]);
  });

  it("lets nobody test, turn off or open what belongs to someone else", async () => {
    const device = await turnOn(ann, "phone");
    await expect(sendTestPush(db, ben.id, device.id, recorder().send)).rejects.toMatchObject({ code: "not_found" });
    await expect(removeDevice(db, ben.id, device.id)).rejects.toMatchObject({ code: "not_found" });
    const note = await db.notification.create({ data: { userId: ann.id, title: "Hers", href: "/tasks" } });
    expect(await openNotification(db, ben.id, note.id)).toBeNull();
    expect((await db.notification.findUniqueOrThrow({ where: { id: note.id } })).readAt).toBeNull();
    expect(await openNotification(db, ann.id, note.id)).toEqual({ href: "/tasks" });
    expect((await db.notification.findUniqueOrThrow({ where: { id: note.id } })).readAt).not.toBeNull();
    expect(await sendTestPush(db, ann.id, device.id, recorder().send)).toEqual({ sent: true });
    await removeDevice(db, ann.id, device.id);
    expect(await db.pushDevice.count()).toBe(0);
  });
});

describe("the message itself, against a local stand-in for a push service", () => {
  let server: Server;
  let status = 201;
  const received: { headers: Record<string, unknown>; body: Buffer }[] = [];
  beforeAll(async () => {
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk) => chunks.push(chunk));
      req.on("end", () => { received.push({ headers: req.headers, body: Buffer.concat(chunks) }); res.writeHead(status); res.end(); });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  });
  afterAll(() => new Promise((resolve) => server.close(resolve)));
  beforeEach(() => { received.length = 0; status = 201; vi.stubEnv("PUSH_STAND_IN_URL", `http://127.0.0.1:${(server.address() as AddressInfo).port}/`); });

  const message = { title: "Notify OS", body: "Hello", url: "/", tag: "1" };

  it("is encrypted so that only that browser can read it, and signed for its push service", async () => {
    const browser = fakeBrowser();
    expect(await sendPush(browser.subscription, message)).toBe("sent");
    expect(browser.open(received[0].body)).toEqual(message);
    expect(received[0].body.toString("latin1")).not.toContain("Hello");
    expect(() => fakeBrowser().open(received[0].body)).toThrow();
    expect(received[0].headers).toMatchObject({ "content-encoding": "aes128gcm", urgency: "high", ttl: "86400" });
    const token = /^vapid t=([^,]+), ?k=(.+)$/.exec(String(received[0].headers.authorization))!;
    expect(token[2]).toBe(pushPublicKey());
    expect(JSON.parse(Buffer.from(token[1].split(".")[1], "base64url").toString())).toMatchObject({ aud: "https://fcm.googleapis.com" });
  });

  it.each([[404, "gone"], [410, "gone"], [429, "busy"], [503, "busy"], [400, "failed"], [500, "failed"]] as const)("reads %s as %s", async (code, outcome) => {
    status = code;
    expect(await sendPush(fakeBrowser().subscription, message)).toBe(outcome);
  });

  it("does not contact a stored address that is not a push service", async () => {
    await turnOn(ann, "phone");
    await db.pushDevice.updateMany({ data: { subscription: encryptSecret(JSON.stringify({ ...fakeBrowser().subscription, endpoint: "https://10.0.0.5/internal" })) } });
    await notify(db, { userId: ann.id, title: "Hello" });
    expect(await sendPushNotifications(db)).toEqual({ sent: 0, removed: 1, failed: 0 });
    expect(received).toHaveLength(0);
  });
});
