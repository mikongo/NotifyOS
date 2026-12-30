import { expect, test, type Page } from "@playwright/test";
import { PASSWORD } from "../support/mail-server";
import { makePdf } from "../support/files";
import { E2E_PASSWORD } from "./global-setup";

const STUB = "http://localhost:3199";

async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("button", { name: "User menu" })).toBeVisible();
}
const settings = (page: Page, values: Record<string, string | null>) => page.evaluate(async (body) => (await fetch("/api/v1/integrations", { method: "PUT", headers: { "Content-Type": "application/json" }, body })).status, JSON.stringify(values));
const KEYS = ["SMTP_HOST", "SMTP_USER", "SMTP_PASSWORD", "EMAIL_FROM"];

test("email is read, sorted, answered with a file attached, and sent only after approval", async ({ page, request }) => {
  await login(page, "shell-admin@notify.test");
  expect(await settings(page, { SMTP_HOST: "mail.notify.test", SMTP_USER: "info@notify.test", SMTP_PASSWORD: PASSWORD, EMAIL_FROM: "Notify OS <info@notify.test>" })).toBe(200);
  try {
    await page.goto("/email/settings");
    await page.getByRole("button", { name: "Turn on", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Read the mailbox: on" })).toBeVisible();
    await page.getByLabel("Sign-off").fill("Warm regards,");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    const look = page.frameLocator('iframe[title="How the email looks"]');
    await expect(look.getByText("Warm regards,")).toBeVisible();
    // The real logo file loaded, so it is packed with the built app.
    expect(await look.getByAltText("Notify Labs").evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(50);

    const deliver = (data: object) => request.post(`${STUB}/mail/deliver`, { data });
    await deliver({ from: '"Asha Grant" <asha@fund.test>', subject: "Your application", html: "<p>You were selected.</p><img src=x onerror=\"document.title='broken'\">" });
    await deliver({ from: '"New Buyer" <buyer@shop.test>', subject: "Your services", text: "Please call me <b>today</b>" });
    await deliver({ from: "news@shop.test", subject: "Weekly newsletter", text: "Offers" });
    await deliver({ from: "staff@shop.test", subject: "My payslip", text: "Is this right?" });
    await page.goto("/email");
    await page.getByRole("button", { name: "Check now" }).click();
    await expect(page.getByTestId("emails-URGENT")).toContainText("Asha Grant");
    await expect(page.getByTestId("emails-NEEDS_REPLY")).toContainText("Reply ready to approve");
    await expect(page.getByTestId("emails-IGNORE")).toContainText("Weekly newsletter");
    await expect(page.getByTestId("emails-UNSORTED")).toContainText("the AI has not seen it");

    await page.getByRole("link", { name: /New Buyer/ }).click();
    await expect(page.getByTestId("email-text")).toHaveText("Please call me <b>today</b>");
    await page.getByRole("button", { name: "Add to CRM" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("link", { name: "New Buyer" })).toBeVisible();

    await page.getByRole("link", { name: "Read the draft reply" }).click();
    await expect(page.getByLabel("To", { exact: true })).toHaveValue("buyer@shop.test");
    await page.getByRole("button", { name: "Check and approve" }).click();
    await page.getByRole("button", { name: "Approve and send" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "CHECK" })).toBeVisible();
    await page.waitForTimeout(1500);
    await expect(page.getByRole("alert").filter({ hasText: "CHECK" })).toBeVisible();
    expect(await (await request.get(`${STUB}/mail/sent`)).json()).toHaveLength(0);

    await page.getByLabel("Message").fill("Hello,\n\nWe will call you today.");
    await page.getByLabel("Choose a file to attach").setInputFiles({ name: "price-list.pdf", mimeType: "application/pdf", buffer: Buffer.from(makePdf(["Price list"])) });
    await expect(page.getByRole("button", { name: /Remove price-list/ })).toBeVisible();
    await page.getByRole("button", { name: "Check and approve" }).click();
    await expect(page.getByRole("dialog").frameLocator("iframe").getByText("We will call you today.")).toBeVisible();
    await page.getByRole("button", { name: "Approve and send" }).click();
    await expect(page).toHaveURL(/\/email\/sent$/);
    await expect(page.getByRole("link", { name: /Re: Your services/ })).toBeVisible();
    const sent = await (await request.get(`${STUB}/mail/sent`)).json() as { to: string[]; raw: string }[];
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toEqual(["buyer@shop.test"]);
    for (const words of ["We will call you today.", "Warm regards,", "price-list", "signature.jpg"]) expect(sent[0].raw).toContain(words);

    await page.goto("/email");
    await expect(page.getByRole("link", { name: /New Buyer/ })).toHaveCount(0);
    await page.getByRole("link", { name: "Done", exact: true }).click();
    await expect(page.getByRole("link", { name: /New Buyer/ })).toBeVisible();
  } finally {
    await settings(page, Object.fromEntries(KEYS.map((key) => [key, null])));
  }
});

test("people without email access cannot open it", async ({ page }) => {
  await login(page, "shell-member@notify.test");
  await expect(page.getByRole("link", { name: "Email", exact: true })).toHaveCount(0);
  expect(await page.evaluate(async () => Promise.all([
    fetch("/api/v1/emails/check", { method: "POST" }), fetch("/api/v1/email-drafts", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }),
  ]).then((all) => all.map((r) => r.status)))).toEqual([403, 403]);
});
