import { createECDH } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { generateRequestDetails, generateVAPIDKeys } from "web-push";
import { badRequest, conflict, notConfigured, notFound } from "./errors";
import { configSource, configValue, saveIntegrationValues } from "./integration-config";
import { endpointHash } from "./push-devices";
import type { AuthUser } from "./rbac";
import { databaseReady, requireDatabase } from "./readiness";
import { decryptSecret, encryptSecret } from "./secrets";

/**
 * Notifications on phones and computers while Notify OS is closed, using standard Web Push.
 *
 * notify() only saves a row. This sends it afterwards, so a slow push service can never delay or undo the work that
 * caused it. Each notification is claimed per device in the database before it is sent, so it goes at most once.
 * A lock screen is public: what is shown is chosen here from fixed words, never taken from the notification.
 */

const KEY = "VAPID_PRIVATE_KEY";
const MAX_DEVICES = 10;
const DAY = 86_400_000;
const TIMEOUT_MS = 10_000;
const BATCH = 40;

// ---- The server's key ------------------------------------------------------------------------------------------

/** The public half is worked out from the private one, so the two can never disagree. A malformed key counts as none. */
function serverKeys() {
  const privateKey = configValue(KEY)?.trim();
  if (!privateKey || !/^[\w-]{43}$/.test(privateKey)) return null;
  try {
    const curve = createECDH("prime256v1");
    curve.setPrivateKey(Buffer.from(privateKey, "base64url"));
    return { privateKey, publicKey: curve.getPublicKey().toString("base64url") };
  } catch {
    return null;
  }
}

/** Public by design: browsers need it to accept messages from this server only. */
export const pushPublicKey = () => serverKeys()?.publicKey ?? null;

export async function pushStatus(db: PrismaClient) {
  const keys = serverKeys();
  const devices = keys && await databaseReady(db, "push") ? await db.pushDevice.count({ where: { serverKey: keys.publicKey } }) : 0;
  return { on: !!keys, onServer: configSource(KEY) === "environment", devices };
}

/** Makes the first key, or replaces it. It is never returned. A replaced key ends every device, which each turn on again. */
export async function makePushKeys(db: PrismaClient, actor: AuthUser) {
  await requireDatabase(db, "push");
  await saveIntegrationValues(db, actor, { [KEY]: generateVAPIDKeys().privateKey });
  await db.pushDevice.deleteMany({ where: { serverKey: { not: pushPublicKey()! } } });
  return pushStatus(db);
}

export async function turnOffPush(db: PrismaClient, actor: AuthUser) {
  if (configSource(KEY) === "environment") throw conflict("This key is set on the server, so it has to be removed there");
  await saveIntegrationValues(db, actor, { [KEY]: null });
  if (await databaseReady(db, "push")) await db.pushDevice.deleteMany({});
}

// ---- Devices ---------------------------------------------------------------------------------------------------

const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/, // Chrome, Edge on Android, Samsung Internet, Opera
  /^[\w.-]+\.push\.apple\.com$/, // Safari and iPhone home screen apps
  /^[\w.-]+\.push\.services\.mozilla\.com$/, // Firefox
  /^[\w.-]+\.notify\.windows\.com$/, // Edge on Windows
];

/** The address comes from a browser, so without this check it could point this server at an internal system. */
export function isPushServiceAddress(address: string) {
  let url: URL;
  try { url = new URL(address); } catch { return false; }
  return url.protocol === "https:" && !url.port && !url.username && !url.password && PUSH_HOSTS.some((host) => host.test(url.hostname));
}

export type PushSubscriptionInput = { endpoint: string; keys: { p256dh: string; auth: string } };

/** "iPhone" or "Android phone, Chrome": enough to recognise it in a list, and no more is kept. */
export function deviceLabel(userAgent: string) {
  const kind = /iPhone/.test(userAgent) ? "iPhone" : /iPad/.test(userAgent) ? "iPad"
    : /Android/.test(userAgent) ? (/Mobile/.test(userAgent) ? "Android phone" : "Android tablet")
    : /Windows/.test(userAgent) ? "Windows computer" : /Macintosh/.test(userAgent) ? "Mac" : /Linux|CrOS/.test(userAgent) ? "Computer" : "Device";
  if (kind === "iPhone" || kind === "iPad") return kind;
  const browser = /SamsungBrowser/.test(userAgent) ? "Samsung Internet" : /Edg/.test(userAgent) ? "Edge" : /OPR/.test(userAgent) ? "Opera"
    : /Firefox/.test(userAgent) ? "Firefox" : /Chrome/.test(userAgent) ? "Chrome" : /Safari/.test(userAgent) ? "Safari" : null;
  return browser ? `${kind}, ${browser}` : kind;
}

/** `fingerprint` lets a browser find itself in the list. The address itself is never returned. */
const shown = (device: { id: string; label: string; createdAt: Date; lastSentAt: Date | null; endpointHash: string }) =>
  ({ id: device.id, label: device.label, createdAt: device.createdAt, lastSentAt: device.lastSentAt, fingerprint: device.endpointHash });

const currentVersion = async (db: PrismaClient, userId: string) =>
  (await db.user.findUniqueOrThrow({ where: { id: userId }, select: { sessionVersion: true } })).sessionVersion;

export async function listDevices(db: PrismaClient, userId: string) {
  const publicKey = pushPublicKey();
  const ready = await databaseReady(db, "push");
  if (!publicKey || !ready) return { ready, publicKey, devices: [] };
  const devices = await db.pushDevice.findMany({ where: { userId, serverKey: publicKey, sessionVersion: await currentVersion(db, userId) }, orderBy: { createdAt: "asc" } });
  return { ready, publicKey, devices: devices.map(shown) };
}

/** Called only after the person pressed the button and their browser agreed. */
export async function addDevice(db: PrismaClient, user: { id: string; sessionId?: string }, input: PushSubscriptionInput & { serverKey: string; userAgent: string }) {
  await requireDatabase(db, "push");
  const publicKey = pushPublicKey();
  if (!publicKey) throw notConfigured("Phone notifications are not set up yet. An administrator can turn them on in Admin → Integrations");
  if (input.serverKey !== publicKey) throw conflict("The setup changed a moment ago. Reload the page and try again");
  if (!isPushServiceAddress(input.endpoint)) throw badRequest("This browser's notification service is not supported. Use Chrome, Edge, Firefox or Safari");
  const hash = endpointHash(input.endpoint);
  const data = {
    userId: user.id, sessionId: user.sessionId ?? null, sessionVersion: await currentVersion(db, user.id), serverKey: publicKey, label: deviceLabel(input.userAgent),
    subscription: encryptSecret(JSON.stringify({ endpoint: input.endpoint, keys: { p256dh: input.keys.p256dh, auth: input.keys.auth } })),
  };
  const device = await db.$transaction(async (tx) => {
    // A shared phone belongs to whoever turned it on last, so the previous person's notifications stop appearing on it.
    await tx.pushDevice.deleteMany({ where: { endpointHash: hash, userId: { not: user.id } } });
    const saved = await tx.pushDevice.upsert({ where: { endpointHash: hash }, update: data, create: { ...data, endpointHash: hash } });
    const others = await tx.pushDevice.findMany({ where: { userId: user.id, id: { not: saved.id } }, orderBy: { createdAt: "desc" }, skip: MAX_DEVICES - 1, select: { id: true } });
    await tx.pushDevice.deleteMany({ where: { id: { in: others.map((other) => other.id) } } });
    return saved;
  });
  return shown(device);
}

/**
 * A browser that still holds a subscription checks in after sign-in. It carries on only for the same person; on a shared
 * phone someone else's device is forgotten, and the browser is told to drop it.
 */
export async function resumeDevice(db: PrismaClient, user: { id: string; sessionId?: string }, endpoint: string) {
  if (!await databaseReady(db, "push")) return { on: false, keep: true };
  const publicKey = pushPublicKey();
  if (!publicKey) return { on: false, keep: false };
  const hash = endpointHash(endpoint);
  await db.pushDevice.deleteMany({ where: { endpointHash: hash, OR: [{ userId: { not: user.id } }, { serverKey: { not: publicKey } }] } });
  const { count } = await db.pushDevice.updateMany({ where: { endpointHash: hash, userId: user.id }, data: { sessionId: user.sessionId ?? null, sessionVersion: await currentVersion(db, user.id) } });
  return { on: count > 0, keep: count > 0 };
}

export async function removeDevice(db: PrismaClient, userId: string, id: string) {
  await requireDatabase(db, "push");
  const { count } = await db.pushDevice.deleteMany({ where: { id, userId } });
  if (!count) throw notFound("Device not found");
}

// ---- What is shown ---------------------------------------------------------------------------------------------

export type PushMessage = { title: string; body: string; url: string; tag: string };

/** By where it leads. Anything not listed, HR and finance included, says nothing about itself. */
const SAFE_WORDS: [RegExp, string][] = [
  [/^\/ai$/, "Sekani has a message for you."],
  [/^\/ai\//, "There is an update from Sekani."],
  [/^\/approvals(?=$|[/?#])/, "There is an update in Approvals."],
  [/^\/tasks(?=$|[/?#])/, "There is an update on a task."],
  [/^\/projects(?=$|[/?#])/, "There is an update on a project."],
  [/^\/(crm|sales)(?=$|[/?#])/, "There is an update in sales."],
  [/^\/marketing(?=$|[/?#])/, "There is an update in marketing."],
  [/^\/fundraising(?=$|[/?#])/, "There is an update in fundraising."],
  [/^\/email(?=$|[/?#])/, "There is an update in Email."],
];

/** Title, body and record never leave the server: the push service and the lock screen get only these words. */
export function pushMessage(notification: { id: string; href: string | null }): PushMessage {
  const words = SAFE_WORDS.find(([path]) => path.test(notification.href ?? ""))?.[1] ?? "You have a new notification.";
  return { title: "Notify OS", body: words, url: `/notifications/${notification.id}`, tag: notification.id };
}

// ---- Sending ---------------------------------------------------------------------------------------------------

export type PushOutcome = "sent" | "gone" | "busy" | "failed";
export type PushSender = (subscription: PushSubscriptionInput, message: PushMessage) => Promise<PushOutcome>;

/** Push services ask who is sending. Only a real https address is accepted as an answer. */
function contact() {
  const base = process.env.AUTH_URL;
  return base?.startsWith("https://") ? new URL(base).origin : "mailto:notify-os@example.com";
}

export const sendPush: PushSender = async (subscription, message) => {
  const keys = serverKeys();
  if (!keys) return "failed";
  // Checked again here: a stored address is not trusted just because it is stored.
  if (!isPushServiceAddress(subscription.endpoint)) return "gone";
  const request = generateRequestDetails(subscription, JSON.stringify(message), {
    vapidDetails: { subject: contact(), publicKey: keys.publicKey, privateKey: keys.privateKey }, TTL: DAY / 1000, urgency: "high", contentEncoding: "aes128gcm",
  });
  const headers = new Headers();
  // fetch works the length out for itself.
  for (const [name, value] of Object.entries(request.headers)) if (name.toLowerCase() !== "content-length") headers.set(name, String(value));
  // The browser tests have no push service, so theirs goes to a stand-in. Only ever set beside the disposable database.
  const standIn = process.env.NOTIFY_TEST_DB === "1" ? process.env.PUSH_STAND_IN_URL : undefined;
  const response = await fetch(standIn ?? request.endpoint, {
    method: "POST", headers, body: new Uint8Array(request.body as Buffer), redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  await response.body?.cancel();
  if (response.ok) return "sent";
  if (response.status === 404 || response.status === 410) return "gone";
  // These two say plainly that it was not taken, so trying again cannot show it twice.
  return response.status === 429 || response.status === 503 ? "busy" : "failed";
};

/** Never throws, and never logs the address or keys. */
async function deliver(db: PrismaClient, device: { id: string; subscription: string }, message: PushMessage, send: PushSender): Promise<PushOutcome> {
  let subscription: PushSubscriptionInput;
  try {
    subscription = JSON.parse(decryptSecret(device.subscription));
  } catch {
    console.warn("[push] A saved device could not be read, for example after ENCRYPTION_KEY changed");
    return "failed";
  }
  const outcome = await send(subscription, message).catch((error: unknown) => {
    console.warn(`[push] Not sent: ${error instanceof Error ? error.name : "unknown error"}`);
    return "failed" as const;
  });
  if (outcome === "gone") await db.pushDevice.deleteMany({ where: { id: device.id } });
  if (outcome === "sent") await db.pushDevice.updateMany({ where: { id: device.id }, data: { lastSentAt: new Date() } });
  return outcome;
}

/**
 * Sends whatever is waiting. Safe to run at any time and from several places at once: the insert claims each
 * notification for each device, and only the run that made the claim sends it.
 */
export async function sendPushNotifications(db: PrismaClient, options: { now?: Date; send?: PushSender; maxMs?: number } = {}) {
  const { now = new Date(), send = sendPush, maxMs = 40_000 } = options;
  const result = { sent: 0, removed: 0, failed: 0 };
  const publicKey = pushPublicKey();
  if (!publicKey || !await databaseReady(db, "push")) return result;
  const since = new Date(now.getTime() - DAY);
  const started = Date.now();
  const busy = new Set<string>();
  while (Date.now() - started < maxMs) {
    const skip = busy.size ? Prisma.sql`AND d."id" NOT IN (${Prisma.join([...busy].map((id) => Prisma.sql`${id}::uuid`))})` : Prisma.empty;
    // Only what arrived after the device was added, is still unread, and belongs to someone whose access has not ended.
    const claimed = await db.$queryRaw<{ deviceId: string; notificationId: string }[]>`
      INSERT INTO "PushDelivery" ("deviceId", "notificationId")
      SELECT d."id", n."id" FROM "Notification" n
      JOIN "User" u ON u."id" = n."userId" AND u."status" = 'ACTIVE'
      JOIN "PushDevice" d ON d."userId" = u."id" AND d."sessionVersion" = u."sessionVersion" AND d."serverKey" = ${publicKey}
      WHERE n."readAt" IS NULL AND n."createdAt" >= ${since} AND n."createdAt" >= d."createdAt" ${skip}
        AND NOT EXISTS (SELECT 1 FROM "PushDelivery" p WHERE p."deviceId" = d."id" AND p."notificationId" = n."id")
      ORDER BY n."createdAt" LIMIT ${BATCH}
      ON CONFLICT DO NOTHING
      RETURNING "deviceId"::text AS "deviceId", "notificationId"::text AS "notificationId"`;
    if (!claimed.length) break;
    const [devices, notifications] = await Promise.all([
      db.pushDevice.findMany({ where: { id: { in: claimed.map((c) => c.deviceId) } }, select: { id: true, subscription: true } }),
      db.notification.findMany({ where: { id: { in: claimed.map((c) => c.notificationId) } }, select: { id: true, href: true } }),
    ]);
    await Promise.all(claimed.map(async (claim) => {
      const device = devices.find((d) => d.id === claim.deviceId);
      const notification = notifications.find((n) => n.id === claim.notificationId);
      if (!device || !notification) return;
      const outcome = await deliver(db, device, pushMessage(notification), send);
      if (outcome === "sent") result.sent += 1;
      else if (outcome === "gone") result.removed += 1;
      else result.failed += 1;
      if (outcome === "busy") {
        busy.add(device.id);
        await db.pushDelivery.deleteMany({ where: claim });
      }
    }));
  }
  return result;
}

/** A test the person asked for, to one of their own devices. */
export async function sendTestPush(db: PrismaClient, userId: string, id: string, send: PushSender = sendPush) {
  await requireDatabase(db, "push");
  const device = await db.pushDevice.findFirst({ where: { id, userId, serverKey: pushPublicKey() ?? "" }, select: { id: true, subscription: true } });
  if (!device) throw notFound("Device not found");
  const outcome = await deliver(db, device, { title: "Notify OS", body: "Notifications are working on this device.", url: "/account", tag: "test" }, send);
  if (outcome === "gone") throw conflict("This device stopped accepting notifications and was removed. Turn it on again from that device");
  if (outcome !== "sent") throw conflict("The notification service did not accept the test. Wait a minute and try again");
  return { sent: true };
}
