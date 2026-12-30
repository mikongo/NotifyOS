// Proves phone notifications against a real push service: real Chrome, real delivery, a disposable local database.
// Run by hand after `next build`; it opens a Chrome window with an empty profile and sends one harmless message to it.
//   npx tsx scripts/with-test-db.ts npx tsx tests/support/try-real-push.ts
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { hashPassword, loadSessionUser } from "../../packages/services/src/identity";
import { notify } from "../../packages/services/src/notifications";
import { makePushKeys, sendPushNotifications } from "../../packages/services/src/push";
import { makeUser, resetDatabase } from "./db";

const PORT = "3107";
const BASE = `http://localhost:${PORT}`;
const PASSWORD = "real-push-password-123";
const db = new PrismaClient();
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function until<T>(what: string, look: () => Promise<T | null | undefined | false>, ms = 30_000): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await wait(500)) { const found = await look().catch(() => null); if (found) return found; }
  throw new Error(`Timed out: ${what}`);
}

const profile = mkdtempSync(path.join(os.tmpdir(), "notify-os-chrome-"));
let server: ReturnType<typeof spawn> | undefined;
let context: Awaited<ReturnType<typeof chromium.launchPersistentContext>> | undefined;
let code = 1;
try {
  await resetDatabase(db);
  const user = await makeUser(db, "real@notify.test", ["SUPER_ADMIN"], { passwordHash: await hashPassword(PASSWORD) });
  await makePushKeys(db, (await loadSessionUser(db, user.id, 0))!);
  server = spawn(process.execPath, ["scripts/start-isolated.mjs"], { env: { ...process.env, PORT, HOSTNAME: "localhost", AUTH_URL: BASE }, stdio: ["ignore", "ignore", "inherit"] });
  await until("the server", async () => (await fetch(`${BASE}/api/v1/health`)).ok, 60_000);

  // Playwright switches off the connection Chrome receives pushes on, so that is left on.
  context = await chromium.launchPersistentContext(profile, { channel: "chrome", headless: false, permissions: ["notifications"], ignoreDefaultArgs: ["--disable-background-networking"] });
  const page = await context.newPage();
  await page.goto(`${BASE}/login`);
  await page.getByLabel("Email").fill("real@notify.test");
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("button", { name: "User menu" }).waitFor();
  await page.goto(`${BASE}/account`);
  await page.getByRole("button", { name: "Turn on for this device" }).click();
  await page.getByTestId("push-device").waitFor({ timeout: 60_000 });
  console.log("PASS Chrome gave a real address, and the server accepted it");

  // Chrome keeps its own record of pushes and notifications, even with every page closed. That is the evidence used below.
  const recorder = await context.newCDPSession(page);
  for (const service of ["pushMessaging", "notifications"] as const) await recorder.send("BackgroundService.setRecording", { shouldRecord: true, service });
  await page.close();
  if (context.pages().some((open) => open.url().startsWith(BASE))) throw new Error("Notify OS is still open");
  await db.$transaction((tx) => notify(tx, { userId: user.id, title: "Private title", body: "Private text", href: "/tasks" }));
  const first = await sendPushNotifications(db);
  if (first.sent !== 1) throw new Error(`Not accepted by the push service: ${JSON.stringify(first)}`);
  // Nothing of Notify OS is open while it travels. Only then is Chrome asked what it showed, and when, from a plain file
  // on the same address that runs none of the app.
  await wait(15_000);
  const lookedAt = Date.now();
  const plain = await context.newPage();
  await plain.goto(`${BASE}/push-sw.js`);
  const log: { service: string; eventName: string; at: number; details: string }[] = [];
  const reader = await context.newCDPSession(plain);
  reader.on("BackgroundService.backgroundServiceEventReceived", ({ backgroundServiceEvent: event }) => log.push({ service: event.service, eventName: event.eventName, at: event.timestamp * 1000, details: JSON.stringify(event.eventMetadata) }));
  for (const service of ["pushMessaging", "notifications"] as const) await reader.send("BackgroundService.startObserving", { service });
  await wait(3000);
  for (const entry of log) console.log("  Chrome log:", new Date(entry.at).toISOString(), entry.service, "|", entry.eventName, entry.at < lookedAt ? "(app closed)" : "(after a page opened)", entry.service === "notifications" ? entry.details : "");
  if (!log.length) {
    const internals = await context.newPage();
    await internals.goto("chrome://gcm-internals");
    await wait(2000);
    console.log((await internals.locator("body").innerText()).replace(/[A-Za-z0-9_:-]{60,}/g, "[hidden]").slice(0, 2500));
  }
  const closed = log.filter((entry) => entry.at < lookedAt);
  if (!closed.some((entry) => entry.service === "pushMessaging")) throw new Error("Chrome recorded no push while the app was closed");
  const displayed = closed.filter((entry) => entry.service === "notifications" && /displayed/i.test(entry.eventName));
  if (displayed.length !== 1 || /Private/.test(JSON.stringify(log))) throw new Error("It was not displayed exactly once, in safe words");
  console.log("PASS It arrived and was shown with every Notify OS page closed, without the private words");

  const again = await sendPushNotifications(db);
  if (again.sent !== 0) throw new Error("It was sent twice");
  console.log("PASS A repeat sends nothing");

  const back = await context.newPage();
  await back.goto(`${BASE}/account`);
  await back.evaluate(async () => (await (await navigator.serviceWorker.ready).pushManager.getSubscription())!.unsubscribe());
  await until("the address to expire", async () => {
    await notify(db, { userId: user.id, title: "After" });
    await sendPushNotifications(db);
    return (await db.pushDevice.count()) === 0;
  });
  console.log("PASS The push service reported the address gone, and the device was removed");
  code = 0;
} catch (error) {
  console.error("FAIL", error instanceof Error ? error.message : error);
} finally {
  await context?.close().catch(() => {});
  server?.kill();
  await db.$disconnect();
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { /* Windows may hold it a moment. */ }
}
process.exit(code);
