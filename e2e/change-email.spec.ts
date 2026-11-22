import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { saveRecoveryKit } from "./recovery-kit";

// Settings → Account: change the email address. A link goes to the new address
// (read here from the database, since tests send no real mail); confirming it
// switches the account and signs it out everywhere.

const db = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL_TEST } } });
test.afterAll(() => db.$disconnect());

const run = Date.now();
const ACCOUNT = { email: `e2e-email-old-${run}@test.local`, password: "Account-Pass-123!" };
const NEW_EMAIL = `e2e-email-new-${run}@test.local`;
const MASTER = "Email-Change-Master-1!";

async function signIn(page: Page, email: string) {
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(ACCOUNT.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

test("change the account email with a confirmation link", async ({ page }) => {
  await page.goto("/auth/signup");
  await page.locator("#name").fill("Email Changer");
  await page.locator("#email").fill(ACCOUNT.email);
  await page.locator("#password").fill(ACCOUNT.password);
  await page.locator("#confirmPassword").fill(ACCOUNT.password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/auth\/signin$/);
  await signIn(page, ACCOUNT.email);
  await expect(page).toHaveURL(/\/vault\/setup$/);
  await page.locator("#masterPassword").fill(MASTER);
  await page.locator("#confirmPassword").fill(MASTER);
  await page.getByRole("button", { name: "Create vault" }).click();
  const create = page.getByRole("dialog");
  await create.locator("#confirm-account-password").fill(ACCOUNT.password);
  await create.getByRole("button", { name: "Create vault" }).click();
  await saveRecoveryKit(page);

  // Ask for the change (account password first).
  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page).toHaveURL(/\/vault\/settings$/);
  await page.locator("#new-email").fill(NEW_EMAIL.toUpperCase());
  await page.getByRole("button", { name: "Change email" }).click();
  const confirm = page.getByRole("dialog");
  await confirm.locator("#confirm-account-password").fill(ACCOUNT.password);
  await confirm.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("Check your new address for a confirmation link.")).toBeVisible();

  const user = await db.user.findFirstOrThrow({ where: { email: ACCOUNT.email } });
  const row = await db.verificationToken.findFirstOrThrow({
    where: { identifier: `change-email:${user.id}:${NEW_EMAIL}` },
  });

  // Opening the link changes nothing until "Confirm" is clicked (mail scanners open links).
  const link = `/auth/change-email?uid=${user.id}&email=${encodeURIComponent(NEW_EMAIL)}&token=${row.token}`;
  await page.goto(link);
  await expect(page.getByRole("heading", { name: "Confirm your new email" })).toBeVisible();
  expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).email).toBe(ACCOUNT.email);
  await page.getByRole("button", { name: "Confirm new email" }).click();
  await expect(page.getByRole("heading", { name: "Email address changed" })).toBeVisible();

  const after = await db.user.findUniqueOrThrow({ where: { id: user.id } });
  expect(after.email).toBe(NEW_EMAIL);
  expect(after.tokenVersion).toBe(user.tokenVersion + 1);

  // This browser was signed out; the old address no longer signs in, the new one does.
  await page.goto("/vault");
  await expect(page).toHaveURL(/\/auth\/signin/);
  await signIn(page, ACCOUNT.email);
  await expect(page.getByText("Invalid email or password.")).toBeVisible();
  await signIn(page, NEW_EMAIL);
  await expect(page).toHaveURL(/\/vault\/unlock$/);

  // The link was single use.
  await page.goto(link);
  await page.getByRole("button", { name: "Confirm new email" }).click();
  await expect(page.getByText(/This link is invalid, expired or already used/)).toBeVisible();
});
