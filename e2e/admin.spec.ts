import { expect, test, type Browser, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";

// The operator page (/admin): only for ADMIN_EMAILS (e2e-admin@test.local in
// playwright.config.ts), after a password confirmation. The operator disables
// an account, which then can't sign in, and re-enables it.

const db = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL_TEST } } });
const run = Date.now();
const ADMIN = { email: "e2e-admin@test.local", password: "Admin-Account-Pass-1!" };
const USER = { email: `e2e-admin-target-${run}@test.local`, password: "Target-Account-Pass-1!" };

test.afterAll(async () => {
  await db.$disconnect();
});

async function signUp(browser: Browser, account: typeof ADMIN): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto("/auth/signup");
  await page.locator("#name").fill("E2E Person");
  await page.locator("#email").fill(account.email);
  await page.locator("#password").fill(account.password);
  await page.locator("#confirmPassword").fill(account.password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/auth\/signin$/);
  return page;
}

async function signIn(page: Page, account: typeof ADMIN) {
  await page.goto("/auth/signin");
  await page.locator("#email").fill(account.email);
  await page.locator("#password").fill(account.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

test("an operator disables and re-enables an account; others can't see the page", async ({
  browser,
}) => {
  // The operator account has a fixed email: start from a clean one.
  await db.user.deleteMany({ where: { email: ADMIN.email } });
  const admin = await signUp(browser, ADMIN);
  const user = await signUp(browser, USER);

  // A regular account gets a 404.
  await signIn(user, USER);
  await expect(user).toHaveURL(/\/vault\/setup$/);
  const response = await user.goto("/admin");
  expect(response?.status()).toBe(404);

  // The operator confirms their password, then sees accounts and health.
  await signIn(admin, ADMIN);
  await expect(admin).toHaveURL(/\/vault\/setup$/);
  await admin.goto("/admin");
  const confirm = admin.getByRole("dialog");
  await confirm.locator("#confirm-account-password").fill(ADMIN.password);
  await confirm.getByRole("button", { name: "Continue" }).click();
  await expect(admin.getByRole("heading", { name: "Configuration health" })).toBeVisible();
  await expect(admin.getByRole("list", { name: "Configuration" })).toContainText(
    "Two-factor sign-in (TOTP_ENCRYPTION_KEY)"
  );
  await expect(admin.getByTestId("stat-Accounts")).toHaveText(/^\d+$/);

  // Disable the account.
  await admin.locator("#admin-find-email").fill(USER.email);
  await admin.getByRole("button", { name: "Find" }).click();
  await admin
    .getByRole("button", { name: `Disable ${USER.email}` })
    .first()
    .click();
  await expect(admin.getByText(`${USER.email} disabled`)).toBeVisible();

  // It can't sign in any more.
  await user.context().clearCookies();
  await signIn(user, USER);
  await expect(user.getByText("This account has been disabled.", { exact: false })).toBeVisible();

  // Re-enable: it signs in again.
  await admin
    .getByRole("button", { name: `Re-enable ${USER.email}` })
    .first()
    .click();
  await expect(admin.getByText(`${USER.email} re-enabled`)).toBeVisible();
  await signIn(user, USER);
  await expect(user).toHaveURL(/\/vault\/setup$/);

  // Send a test email to the operator's own address (logged, not sent, in E2E).
  await admin.getByRole("button", { name: "Send a test email" }).click();
  await expect(admin.getByText("Test email sent.", { exact: false })).toBeVisible();

  const operatorLog = await db.auditLog.findMany({
    where: { user: { email: ADMIN.email }, action: { startsWith: "admin." } },
    select: { action: true },
  });
  expect(operatorLog.map((a) => a.action).sort()).toEqual([
    "admin.email.test",
    "admin.user.disabled",
    "admin.user.enabled",
  ]);
});
