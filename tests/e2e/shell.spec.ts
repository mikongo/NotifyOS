import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";
import { NAV_ITEMS } from "../../src/lib/navigation";
import { E2E_PASSWORD } from "./global-setup";

async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("button", { name: "Toggle sidebar", exact: true })).toBeVisible();
}

const prisma = new PrismaClient();
test.afterAll(() => prisma.$disconnect());

const sidebar = (page: Page) => page.locator('[data-sidebar="sidebar"]');

test("Super Admin sees every module, and each page opens", async ({ page }) => {
  test.setTimeout(300000);
  await login(page, "shell-admin@notify.test");
  for (const item of NAV_ITEMS) {
    await expect(sidebar(page).getByRole("link", { name: item.label, exact: true })).toBeVisible();
    const response = await page.goto(item.href);
    expect(response?.status(), item.href).toBe(200);
    await expect(page.getByRole("heading", { level: 1, name: item.label })).toBeVisible();
    if (!item.built) await expect(page.getByText("Not built yet")).toBeVisible();
  }
});

test("the sidebar only shows what the role allows, and hidden pages stay blocked", async ({ page }) => {
  await login(page, "shell-member@notify.test");
  const expected = ["Projects", "Documents", "Tasks & Calendar"];
  const labels = (await sidebar(page).getByRole("link").allInnerTexts()).map((text) => text.split("\n")[0].trim());
  expect(labels.slice(1)).toEqual(expected); // the first link is the logo

  for (const href of ["/people", "/finance", "/crm", "/admin/users", "/admin/audit", "/admin/integrations", "/admin/components", "/admin/settings", "/dashboard"]) {
    await page.goto(href);
    await expect(page, href).toHaveURL(/\/forbidden/);
  }
});

test("HR reaches People and not Finance", async ({ page }) => {
  await login(page, "shell-hr@notify.test");
  await sidebar(page).getByRole("link", { name: "People" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "People" })).toBeVisible();
  await page.goto("/finance");
  await expect(page).toHaveURL(/\/forbidden/);
});

test("the menu shows what is waiting for the person, and marks the page they are on", async ({ page }) => {
  const user = await prisma.user.findUniqueOrThrow({ where: { email: "shell-member@notify.test" } });
  const count = sidebar(page).getByTestId("nav-count-tasks");
  await login(page, "shell-member@notify.test");
  await page.goto("/tasks");
  await expect(sidebar(page).getByRole("link", { name: "Tasks & Calendar", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(sidebar(page).locator("[aria-current=page]")).toHaveCount(1);
  const before = await page.request.get("/api/v1/navigation/counts").then(async (response) => (await response.json()).data.tasks as number);
  const task = await prisma.task.create({ data: { title: "Menu count", assigneeId: user.id, dueDate: new Date("2020-01-01") } });
  try {
    await page.reload();
    await expect(count).toHaveText(`${before + 1} waiting for you`);
  } finally { await prisma.task.delete({ where: { id: task.id } }); }
});

test("the sidebar collapses to icons and remembers it", async ({ page }) => {
  await login(page, "shell-admin@notify.test");
  // A click before the page has hydrated does nothing, so retry until it takes effect.
  await expect(async () => {
    await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
    await expect(page.locator('[data-slot="sidebar"][data-state="collapsed"]')).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 60000 });
  await page.reload();
  await expect(page.locator('[data-slot="sidebar"][data-state="collapsed"]')).toBeVisible();
  await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
  await expect(page.locator('[data-slot="sidebar"][data-state="expanded"]')).toBeVisible();
});

test("a page's own menu sits in the middle of the top row, and its highlight slides", async ({ page }) => {
  await login(page, "shell-admin@notify.test");
  await page.goto("/crm");
  const menu = page.getByRole("navigation", { name: "CRM sections" });
  const middle = async (locator: ReturnType<Page["locator"]>) => { const box = (await locator.boundingBox())!; return { x: box.x + box.width / 2, y: box.y + box.height / 2, right: box.x + box.width, left: box.x }; };
  const [bar, toggle, search] = await Promise.all([middle(menu), middle(page.getByRole("button", { name: "Toggle sidebar", exact: true })), middle(page.getByRole("button", { name: "Search", exact: true }))]);
  expect(Math.abs(bar.y - toggle.y)).toBeLessThanOrEqual(2);
  expect(Math.abs(bar.y - search.y)).toBeLessThanOrEqual(2);
  expect(bar.left).toBeGreaterThan(toggle.right);
  expect(bar.right).toBeLessThan(search.left);
  const heading = await middle(page.getByRole("heading", { level: 1, name: "CRM" }));
  expect(heading.y).toBeGreaterThan(bar.y);

  const highlight = menu.getByTestId("section-highlight");
  await menu.getByRole("link", { name: "Leads", exact: true }).click();
  await expect(page).toHaveURL(/\/crm\/leads$/);
  await expect(menu.getByRole("link", { name: "Leads", exact: true })).toHaveAttribute("aria-current", "page");
  await expect.poll(async () => Math.abs((await middle(highlight)).x - (await middle(menu.getByRole("link", { name: "Leads", exact: true }))).x)).toBeLessThanOrEqual(1);
});

test("each sidebar section folds away and stays folded", async ({ page }) => {
  await login(page, "shell-admin@notify.test");
  const heading = sidebar(page).getByRole("button", { name: "Business", exact: true });
  await expect(async () => {
    await heading.click();
    await expect(heading).toHaveAttribute("aria-expanded", "false", { timeout: 3000 });
  }).toPass();
  await expect(sidebar(page).getByRole("link", { name: "CRM", exact: true })).toBeHidden();
  await expect(sidebar(page).getByRole("link", { name: "People", exact: true })).toBeVisible();
  await page.reload();
  await expect(heading).toHaveAttribute("aria-expanded", "false");
  await expect(sidebar(page).getByRole("link", { name: "CRM", exact: true })).toBeHidden();
  await heading.click();
  await expect(sidebar(page).getByRole("link", { name: "CRM", exact: true })).toBeVisible();
});

test("global search finds real records for admins and respects permissions", async ({ page }) => {
  await login(page, "shell-admin@notify.test");
  // In dev the page can show before its script has loaded, and a key pressed then goes nowhere.
  await expect(async () => {
    await page.keyboard.press("Control+k");
    await expect(page.getByPlaceholder("Search modules and records...")).toBeVisible({ timeout: 3000 });
  }).toPass();
  await page.getByPlaceholder("Search modules and records...").fill("shell-hr");
  await expect(page.getByRole("option", { name: /shell-hr@notify\.test/ })).toBeVisible();
  await page.getByRole("option", { name: /shell-hr@notify\.test/ }).click();
  await expect(page).toHaveURL(/\/admin\/users/);

  const context = await page.context().browser()!.newContext({ baseURL: "http://localhost:3101" });
  const memberPage = await context.newPage();
  await login(memberPage, "shell-member@notify.test");
  const denied = await memberPage.request.get("/api/v1/search?q=shell-hr");
  expect((await denied.json()).data).toEqual([]);
  await memberPage.getByRole("button", { name: "Search" }).click();
  await memberPage.getByPlaceholder("Search modules and records...").fill("finance");
  await expect(memberPage.getByText("Nothing found.")).toBeVisible();
  await context.close();
});

test("a role change produces a notification that can be read", async ({ browser }) => {
  const adminContext = await browser.newContext({ baseURL: "http://localhost:3101" });
  const admin = await adminContext.newPage();
  await login(admin, "shell-admin@notify.test");
  await admin.goto("/admin/users");
  const row = admin.getByTestId("user-shell-member@notify.test");
  await row.getByRole("button", { name: "Edit roles" }).click();
  await admin.getByRole("dialog").getByLabel("MARKETING", { exact: true }).check();
  await admin.getByRole("button", { name: "Save roles" }).click();
  await expect(row).toContainText("MARKETING");

  const memberContext = await browser.newContext({ baseURL: "http://localhost:3101" });
  const member = await memberContext.newPage();
  await login(member, "shell-member@notify.test");
  // Sekani's timed checks may have written to them too, depending on the time of day, so the count is not fixed.
  await expect(member.getByRole("button", { name: /^Notifications, \d+ unread$/ })).toBeVisible();
  await member.getByRole("button", { name: /Notifications/ }).click();
  await expect(member.getByText("Your roles changed")).toBeVisible();
  await member.getByRole("button", { name: "Mark all read" }).click();
  await expect(member.getByRole("button", { name: "Notifications", exact: true })).toBeVisible();

  // Someone else's notifications are out of reach.
  const adminView = await admin.request.get("/api/v1/notifications");
  expect((await adminView.json()).data.items.map((n: { title: string }) => n.title)).not.toContain("Your roles changed");

  await row.getByRole("button", { name: "Edit roles" }).click();
  await admin.getByRole("dialog").getByLabel("MARKETING", { exact: true }).uncheck();
  await admin.getByRole("button", { name: "Save roles" }).click();
  await adminContext.close();
  await memberContext.close();
});

test("the AI panel talks to the agents, and is hidden from roles without them", async ({ page, browser }) => {
  await login(page, "shell-admin@notify.test");
  const panel = page.getByRole("complementary", { name: "Sekani" });
  await expect(async () => {
    await page.getByRole("button", { name: "Open Sekani" }).click();
    await expect(panel).toBeVisible({ timeout: 3000 });
  }).toPass();
  await expect(panel.getByLabel("Agent", { exact: true })).toHaveValue("guide");
  await expect(panel.getByTestId("sekani-check-in")).toContainText("I'm Sekani");
  await panel.getByLabel("Message to Sekani").fill("Hello from the panel");
  await panel.getByRole("button", { name: "Send" }).click();
  await expect(panel.getByTestId("turn-agent")).toContainText("Stub reply to: Hello from the panel");
  // The agent for a task is picked from the list of chats.
  await panel.getByRole("button", { name: "Choose an agent" }).click();
  await panel.getByRole("list", { name: "Agents" }).getByRole("button", { name: "Finance", exact: true }).click();
  await expect(panel.getByLabel("Agent", { exact: true })).toHaveValue("finance");

  const context = await browser.newContext({ baseURL: "http://localhost:3101" });
  const member = await context.newPage();
  await login(member, "shell-member@notify.test");
  await expect(member.getByRole("button", { name: "Ask Sekani" })).toHaveCount(0);
  await context.close();
});

test("the app can be installed: a manifest with icons, and a menu entry", async ({ page }) => {
  await login(page, "shell-admin@notify.test");
  const manifest = await (await page.request.get("/manifest.webmanifest")).json();
  expect(manifest.display).toBe("standalone");
  for (const icon of manifest.icons) expect((await page.request.get(icon.src)).status(), icon.src).toBe(200);
  await page.getByRole("button", { name: "User menu" }).click();
  await expect(page.getByRole("menuitem", { name: /Install app/ })).toBeVisible();
});

test("integrations show presence only, never values", async ({ page }) => {
  await login(page, "shell-admin@notify.test");
  await page.goto("/admin/integrations");
  await expect(page.getByTestId("integration-auth")).toContainText("Set up");
  await expect(page.getByTestId("integration-encryption")).toContainText("Set up");
  await expect(page.getByTestId("integration-google")).toContainText("Not set");
  const text = await page.getByRole("main").innerText();
  expect(text).not.toContain(process.env.AUTH_SECRET!);
  expect(text).not.toContain(process.env.ENCRYPTION_KEY!);

  // A key saved on the screen is stored, shown only as set, and can be removed again.
  const card = page.getByTestId("integration-google");
  await card.getByRole("button", { name: "Edit" }).click();
  await page.getByLabel("Client ID").fill("e2e-client-id.apps.googleusercontent.com");
  await page.getByLabel("Client secret").fill("sk_test_e2e_should_never_be_shown");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(card).toContainText("Set up");
  expect(await page.content()).not.toContain("sk_test_e2e_should_never_be_shown");
  await card.getByRole("button", { name: "Edit" }).click();
  // Each Remove turns into Keep once pressed, so always press the first one left.
  await page.getByRole("button", { name: "Remove" }).first().click();
  await page.getByRole("button", { name: "Remove" }).first().click();
  await expect(page.getByRole("button", { name: "Keep" })).toHaveCount(2);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(card).toContainText("Not set");
});

test("audit logs list real events and can be filtered", async ({ page }) => {
  await login(page, "shell-admin@notify.test");
  await page.goto("/admin/audit");
  await page.getByLabel("Filter by action").fill("auth.login");
  await page.getByRole("button", { name: "Filter" }).click();
  await expect(page).toHaveURL(/action=auth\.login/);
  await expect(page.locator("tbody").getByText("shell-admin@notify.test").first()).toBeVisible();
  await expect(page.locator("tbody").getByText("invitation.bootstrap")).toHaveCount(0);
});

test("the component library renders every section and overlays open", async ({ page }) => {
  await login(page, "shell-admin@notify.test");
  await page.goto("/admin/components");
  for (const section of ["Colours", "Buttons", "Form fields", "Overlays", "Alerts", "Tabs", "Table"]) {
    await expect(page.getByTestId(`gallery-${section}`)).toBeVisible();
  }
  await page.getByTestId("gallery-Overlays").getByRole("button", { name: "Dialog" }).click();
  await expect(page.getByRole("dialog", { name: "Example dialog" })).toBeVisible();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("the sidebar opens as a sheet and nothing scrolls sideways", async ({ page }) => {
    await login(page, "shell-admin@notify.test");
    for (const href of ["/", "/admin/users", "/admin/audit", "/admin/components", "/crm"]) {
      await page.goto(href);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, href).toBeLessThanOrEqual(0);
    }
    await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
    await page.getByRole("dialog").getByRole("link", { name: "Sales" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Sales" })).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("long names and links stay inside a small screen", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await login(page, "shell-admin@notify.test");
    const link = "https://docs.example.test/forms/d/e/1FAIpQLSeaWGAxjjbQ9hNb6o2Q4g7NIllJWjyglCFvJ2FiuUC2YIsw/viewform";
    const headers = { Origin: "http://localhost:3101" };
    const made = await page.request.post("/api/v1/organisations", { headers, data: { name: `PhoneTest${"longname".repeat(8)}`, notes: link } });
    expect(made.status(), await made.text()).toBe(201);
    const { id } = (await made.json()).data;
    const event = await page.request.post("/api/v1/activities", { headers, data: { type: "CALL", subject: link, organisationId: id, dueAt: new Date().toISOString() } });
    expect(event.status(), await event.text()).toBe(201);
    for (const href of ["/dashboard", "/crm", "/crm/organisations", `/crm/organisations/${id}`, "/tasks/calendar", "/marketing", "/marketing/content", "/finance", "/sales"]) {
      await page.goto(href);
      const wide = await page.evaluate(() => {
        const edge = document.documentElement.clientWidth;
        const found = document.documentElement.scrollWidth > edge ? ["the page"] : [];
        for (const el of document.querySelectorAll("main a, main button, main h1, main h2, main p, main span")) {
          // Tabs, boards and tables may scroll inside their own box, and card decoration is cut on purpose.
          let box = el.parentElement;
          while (box && box.dataset.slot !== "sidebar-inset" && getComputedStyle(box).overflowX === "visible") box = box.parentElement;
          if (box?.dataset.slot === "sidebar-inset" && el.getBoundingClientRect().right > edge + 1) found.push(`${el.tagName} ${el.textContent?.slice(0, 40)}`);
        }
        return found;
      });
      expect(wide, href).toEqual([]);
    }
  });
});

test("after signing in, the welcome intro plays once and opens Sekani", async ({ page }) => {
  // Test browsers skip the intro so it cannot get in the way of other tests; this one asks for it.
  await page.addInitScript(() => { (window as unknown as { __SEKANI_WELCOME_FORCE: boolean }).__SEKANI_WELCOME_FORCE = true; });
  await page.goto("/login");
  await page.getByLabel("Email").fill("shell-admin@notify.test");
  await page.getByLabel("Password", { exact: true }).fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();

  const intro = page.getByTestId("sekani-welcome");
  await expect(intro).toBeVisible();
  await expect(intro.getByAltText("Notify Labs").first()).toBeVisible();
  await intro.getByRole("button", { name: "Talk to Sekani" }).click();
  await expect(intro).toHaveCount(0);
  const panel = page.getByRole("dialog");
  await expect(panel.getByTestId("sekani-check-in")).toContainText("I'm Sekani");
  await expect(panel.getByLabel("Agent", { exact: true })).toHaveValue("guide");

  // Once per sign-in, not on every page.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await expect(intro).toHaveCount(0);
});
