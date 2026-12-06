import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";

// Account-password reset by email, on the main e2e server (emails are logged, and
// the token is read from the database) and on a second server on the same build
// that can't send email at all (playwright.config.ts, NO_EMAIL_PORT).

const db = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL_TEST } } });
test.afterAll(() => db.$disconnect());

const NO_EMAIL_URL = `http://localhost:${Number(process.env.E2E_PORT ?? 3210) + 1}`;
const run = Date.now();
const PASSWORD = "Account-Pass-123!";
const NEW_PASSWORD = "Brand-New-Account-Pass-456!";

async function signUp(page: Page, origin: string, email: string) {
  await page.goto(`${origin}/auth/signup`);
  await page.locator("#name").fill("Reset Tester");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(PASSWORD);
  await page.locator("#confirmPassword").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/auth\/signin$/);
}

async function signIn(page: Page, email: string, password: string) {
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

test("reset a forgotten account password with the emailed link", async ({ page, baseURL }) => {
  const email = `e2e-reset-${run}@test.local`;
  await signUp(page, baseURL!, email);

  await page.getByRole("link", { name: "Forgot password?" }).click();
  await expect(page).toHaveURL(/\/auth\/forgot-password$/);
  await page.locator("#email").fill(email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByText("Check your inbox")).toBeVisible();

  const row = await db.verificationToken.findFirstOrThrow({
    where: { identifier: `reset:${email}` },
  });
  await page.goto(`/auth/reset-password?email=${encodeURIComponent(email)}&token=${row.token}`);
  await page.locator("#password").fill(NEW_PASSWORD);
  await page.locator("#confirmPassword").fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Update password" }).click();
  await expect(page.getByText("Password updated")).toBeVisible();

  await expect(page).toHaveURL(/\/auth\/signin$/);
  await signIn(page, email, NEW_PASSWORD);
  await expect(page).toHaveURL(/\/vault\/setup$/);
});

test("a server without email hides password reset and explains why", async ({ page }) => {
  const email = `e2e-no-email-${run}@test.local`;
  // Sign-up is unchanged: the account is verified at once, since no link can be sent.
  await signUp(page, NO_EMAIL_URL, email);
  await expect(page.locator("#password")).toBeVisible();
  await expect(page.getByRole("link", { name: "Forgot password?" })).toHaveCount(0);

  await page.goto(`${NO_EMAIL_URL}/auth/forgot-password`);
  await expect(page.getByRole("heading", { name: "Password reset isn't available" })).toBeVisible();
  await expect(page.getByText("can't send email")).toBeVisible();
  await expect(page.locator("#email")).toHaveCount(0);
  expect(await db.verificationToken.count({ where: { identifier: `reset:${email}` } })).toBe(0);

  await page.getByRole("link", { name: "Back to sign in" }).click();
  await signIn(page, email, PASSWORD);
  await expect(page).toHaveURL(/\/vault\/setup$/);
});
