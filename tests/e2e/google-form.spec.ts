import { createHmac } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { formResponse } from "../support/google-form";
import { E2E_PASSWORD } from "./global-setup";

async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("button", { name: "User menu" })).toBeVisible();
}

test("an admin turns the form on, a signed response becomes one readable lead, and turning it off stops it", async ({ page, request }) => {
  await login(page, "shell-admin@notify.test");
  await page.goto("/admin/integrations");
  const card = page.getByTestId("integration-google-form");
  await expect(card).toContainText("Off");
  await card.getByRole("button", { name: "Generate key" }).click();
  await expect(card.getByTestId("google-form-key")).toContainText("ngf_");
  const key = (await card.getByTestId("google-form-key").textContent())!;

  const send = (message: unknown, secret = key) => {
    const data = JSON.stringify(message);
    return request.post("/api/v1/webhooks/google-form", { headers: { "Content-Type": "application/json", "X-Notify-Signature": createHmac("sha256", secret).update(data).digest("hex") }, data });
  };
  const message = formResponse("e2e-response", { name: "Form Person", email: "form.person@form-e2e.test", phone: "0733 111 222", more: "<b>Bookings</b>" });
  expect((await send(message, "wrong")).status()).toBe(401);
  expect((await request.post("/api/v1/webhooks/google-form", { data: message })).status()).toBe(401);
  expect((await send({ type: "response", padding: "x".repeat(400_001) })).status()).toBe(413);
  expect(await (await send({ type: "test" })).json()).toEqual({ data: { status: "test" } });
  expect(await (await send(message)).json()).toEqual({ data: { status: "created" } });
  expect(await (await send(message)).json()).toEqual({ data: { status: "duplicate" } });

  await page.reload();
  await expect(card).toContainText("On");
  await expect(card.getByTestId("google-form-key")).toHaveCount(0);

  await page.goto("/crm/leads?q=Form%20Person");
  await expect(page.getByTestId("lead-Form Person")).toHaveCount(1);
  await expect(page.getByTestId("lead-Form Person")).toContainText("Google Form: AI Skills for 2027");
  await page.getByTestId("lead-Form Person").getByRole("button", { name: "Details" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Interested in: Learn AI, Automation");
  // Shown as typed, never as HTML.
  await expect(dialog).toContainText("<b>Bookings</b>");

  await page.goto("/admin/integrations");
  await card.getByRole("button", { name: "Turn off" }).click();
  await card.getByRole("button", { name: "Turn it off" }).click();
  await expect(card.getByRole("button", { name: "Generate key" })).toBeVisible();
  expect((await send(message)).status()).toBe(503);
});

test("someone without access to integrations cannot make a key", async ({ page }) => {
  await login(page, "shell-sales@notify.test");
  const response = await page.request.post("/api/v1/integrations/google-form", { headers: { Origin: new URL(page.url()).origin } });
  expect(response.status()).toBe(403);
});
