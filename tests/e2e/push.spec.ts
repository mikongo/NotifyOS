import { expect, test, type Locator, type Page } from "@playwright/test";
import { fakeBrowser } from "../support/push";
import { E2E_PASSWORD } from "./global-setup";

// The browser Playwright ships has no push service of its own, so its subscription is a pretend one and the server sends
// to a stand-in. Everything else is real: the pages, the server's encryption, and the service worker that shows it.
const STUB = "http://localhost:3199";
const EMAIL = "shell-pm@notify.test";

// The full browser: the cut-down one the other tests use reports notifications as blocked whatever it is told.
test.use({ channel: "chromium" });

async function login(page: Page, email = EMAIL, to = "/login") {
  await page.goto(to);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  // Not the user menu, which a phone keeps inside its side menu.
  await expect(page.getByRole("button", { name: /^Notifications/ })).toBeVisible();
}

/** Signs in as the form does, without opening the person's home page. In development each page is built on first use, and those took most of the time limit. */
async function signIn(page: Page, email: string) {
  const { csrfToken } = await (await page.request.get("/api/auth/csrf")).json() as { csrfToken: string };
  await page.request.post("/api/auth/callback/credentials", { headers: { "X-Auth-Return-Redirect": "1" }, form: { csrfToken, email, password: E2E_PASSWORD, totp: "" } });
  const session = await (await page.request.get("/api/auth/session")).json() as { user?: { email?: string } } | null;
  expect(session?.user?.email).toBe(email);
}

/** A click before the page's scripts have started does nothing, so try until it takes effect. */
async function clickUntil(button: Locator, reacted: () => Promise<void>) {
  await expect(async () => {
    if (await button.isVisible()) await button.click({ timeout: 5000 });
    await reacted();
  }).toPass();
}

async function pretendPush(page: Page, subscription: ReturnType<typeof fakeBrowser>["subscription"]) {
  await page.addInitScript((given) => {
    const made = { endpoint: given.endpoint, toJSON: () => given, unsubscribe: async () => { localStorage.removeItem("pretend-push"); return true; } };
    PushManager.prototype.getSubscription = async () => (localStorage.getItem("pretend-push") ? made as unknown as PushSubscription : null);
    PushManager.prototype.subscribe = async () => { localStorage.setItem("pretend-push", "1"); return made as unknown as PushSubscription; };
  }, subscription);
}

test("an admin turns it on, a person adds their device, and a notification reaches it with the app closed", async ({ page, context, request, browser }) => {
  const admin = await browser.newPage();
  await signIn(admin, "shell-admin@notify.test");
  await admin.goto("/admin/integrations");
  const card = admin.getByTestId("integration-push");
  // It is disabled while the key is being made.
  const turnOn = card.getByRole("button", { name: "Turn on", disabled: false });
  await clickUntil(turnOn, () => expect(turnOn).toHaveCount(0, { timeout: 5000 }));
  await expect(card).toContainText("0 devices are on");

  await context.grantPermissions(["notifications"]);
  const device = fakeBrowser("e2e-device");
  await pretendPush(page, device.subscription);
  await signIn(page, EMAIL);
  await page.goto("/account#phone");
  const phone = page.getByTestId("phone-notifications");
  await phone.getByRole("button", { name: "Turn on for this device" }).click();
  await expect(phone.getByTestId("push-device")).toContainText("This device");
  await phone.getByRole("button", { name: "Send a test" }).click();
  await expect(phone.getByRole("status")).toContainText("Test sent");

  const received = async () => ((await (await request.get(`${STUB}/push/received`)).json()) as { body: string }[]).map((push) => ({ raw: push.body, message: device.open(Buffer.from(push.body, "base64")) }));
  expect((await received())[0].message).toMatchObject({ body: "Notifications are working on this device." });

  // The person's app is closed. Sekani leaves them a message, as it would on any day.
  await page.goto("about:blank");
  const users = await (await admin.request.get("/api/v1/users")).json() as { data: { id: string; email: string }[] };
  const person = users.data.find((user) => user.email === EMAIL)!;
  const headers = { Origin: new URL(admin.url()).origin };
  const task = await admin.request.post("/api/v1/tasks", { headers, data: { title: "Late for the push test", assigneeId: person.id, dueDate: new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10) } });
  expect(task.ok(), await task.text()).toBe(true);
  const nudge = await admin.request.post("/api/v1/sekani/nudges", { headers, data: { userId: person.id } });
  expect(nudge.ok(), await nudge.text()).toBe(true);
  const aboutSekani = async () => (await received()).filter((push) => push.message.body === "Sekani has a message for you.");
  await expect.poll(async () => (await aboutSekani()).length).toBe(1);
  const push = (await aboutSekani())[0];
  expect(Object.keys(push.message).sort()).toEqual(["body", "tag", "title", "url"]);

  // Hand exactly what was sent to the real service worker and see what it shows.
  await page.goto("/account");
  const cdp = await context.newCDPSession(page);
  const registration = new Promise<string>((resolve) => cdp.on("ServiceWorker.workerRegistrationUpdated", ({ registrations }) => { if (registrations[0]) resolve(registrations[0].registrationId); }));
  await cdp.send("ServiceWorker.enable");
  await cdp.send("ServiceWorker.deliverPushMessage", { origin: new URL(page.url()).origin, registrationId: await registration, data: JSON.stringify(push.message) });
  await expect.poll(() => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => ({ title: n.title, body: n.body, data: n.data })))).toEqual([{ title: "Notify OS", body: "Sekani has a message for you.", data: { url: push.message.url } }]);

  // Later requests do not send it again.
  await page.reload();
  await admin.reload();
  expect(await aboutSekani()).toHaveLength(1);

  // Signing out stops this device on both sides.
  const signOut = page.getByRole("menuitem", { name: "Sign out" });
  await clickUntil(page.getByRole("button", { name: "User menu" }), () => expect(signOut).toBeVisible({ timeout: 5000 }));
  await signOut.click();
  await expect(page).toHaveURL(/\/login/);
  await admin.reload();
  await expect(card).toContainText("0 devices are on");
  await admin.close();

  // A tap while signed out asks for sign-in first, then opens the right page.
  await page.goto(push.message.url);
  await expect(page).toHaveURL(/\/login\?next=/);
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password", { exact: true }).fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/ai$/);
});

test("someone else's notification, and any other return address, lead home", async ({ page }) => {
  await login(page, EMAIL, "/login?next=https://evil.test/notifications/11111111-1111-4111-8111-111111111111");
  // Their own home page.
  await expect(page).toHaveURL(/localhost:\d+\/projects$/);
  await page.goto("/notifications/11111111-1111-4111-8111-111111111111");
  await expect(page).toHaveURL(/localhost:\d+\/projects$/);
});

test("says plainly when a browser is blocked, or an iPhone needs the Home Screen first", async ({ browser }) => {
  const iphone = await browser.newContext({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1", viewport: { width: 390, height: 844 } });
  const phone = await iphone.newPage();
  await login(phone);
  await phone.goto("/account");
  await expect(phone.getByTestId("phone-notifications")).toContainText("add Notify OS to your Home Screen first");
  await iphone.close();

  const blocked = await browser.newContext();
  await blocked.addInitScript(() => Object.defineProperty(Notification, "permission", { get: () => "denied" }));
  const page = await blocked.newPage();
  await login(page);
  await page.goto("/account");
  await expect(page.getByTestId("phone-notifications")).toContainText("blocked on this device");
  await expect(page.getByRole("button", { name: "Turn on for this device" })).toHaveCount(0);
  await blocked.close();
});

test("someone without access to integrations cannot make the key", async ({ page }) => {
  await login(page, "shell-sales@notify.test");
  const response = await page.request.post("/api/v1/integrations/push", { headers: { Origin: new URL(page.url()).origin } });
  expect(response.status()).toBe(403);
});
