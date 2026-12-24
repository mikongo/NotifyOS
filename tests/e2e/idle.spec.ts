import { expect, test } from "@playwright/test";

const AFTER_TWO_MINUTES = 2 * 60 * 1000 + 2000;

test("the idle screen covers a half-filled form, and the first click or key only closes it", async ({ page }) => {
  await page.clock.install();
  await page.goto("/login");
  const email = page.getByLabel("Email");
  const password = page.getByLabel("Password", { exact: true });
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeEnabled();
  await email.fill("half@typed.test");
  await password.fill("abc");
  const idle = page.getByTestId("idle-screen");
  await expect(idle).toHaveCount(0);

  // A key press closes it and types nothing.
  await page.clock.runFor(AFTER_TWO_MINUTES);
  await expect(idle).toBeVisible();
  await page.keyboard.press("x");
  await expect(idle).toHaveCount(0);
  await page.clock.runFor(100);
  await expect(password).toHaveValue("abc");
  await expect(password).toBeFocused();

  // A click where a button sits closes it and presses nothing.
  const show = await page.getByRole("button", { name: "Show password" }).boundingBox();
  await page.mouse.move(show!.x + show!.width / 2, show!.y + show!.height / 2);
  await page.clock.runFor(AFTER_TWO_MINUTES);
  await expect(idle).toBeVisible();
  await page.mouse.down();
  await page.mouse.up();
  await page.clock.runFor(100);
  await expect(idle).toHaveCount(0);
  await expect(password).toHaveAttribute("type", "password");
  await expect(email).toHaveValue("half@typed.test");
});
