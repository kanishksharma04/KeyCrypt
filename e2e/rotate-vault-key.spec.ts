import { expect, test, type Page } from "@playwright/test";
import { saveRecoveryKit } from "./recovery-kit";

// Settings → Vault key → Rotate: everything is re-encrypted under a new key,
// a new recovery key replaces the old one, and other open tabs lock.

const run = Date.now();
const ACCOUNT = { email: `e2e-rotate-${run}@test.local`, password: "Account-Pass-123!" };
const MASTER = "Rotate-Master-Pass-1!";
const NOTE = { name: "Alarm code", content: "4711-0815" };

async function confirmAccountPassword(page: Page, buttonName: string) {
  const dialog = page.getByRole("dialog");
  await dialog.locator("#confirm-account-password").fill(ACCOUNT.password);
  await dialog.getByRole("button", { name: buttonName }).click();
}

async function unlockWith(page: Page, masterPassword: string) {
  await expect(page).toHaveURL(/\/vault\/unlock$/);
  await page.locator("#masterPassword").fill(masterPassword);
  await page.getByRole("button", { name: "Unlock vault" }).click();
  await expect(page).toHaveURL(/\/vault$/);
}

test("rotate the vault key: items still open, the old recovery key stops working, other tabs lock", async ({
  page,
  context,
}) => {
  test.setTimeout(180_000);

  // Sign up, create the vault, save the recovery kit, add a note.
  await page.goto("/auth/signup");
  await page.locator("#name").fill("Rotate User");
  await page.locator("#email").fill(ACCOUNT.email);
  await page.locator("#password").fill(ACCOUNT.password);
  await page.locator("#confirmPassword").fill(ACCOUNT.password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/auth\/signin$/);
  await page.locator("#email").fill(ACCOUNT.email);
  await page.locator("#password").fill(ACCOUNT.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/vault\/setup$/);
  await page.locator("#masterPassword").fill(MASTER);
  await page.locator("#confirmPassword").fill(MASTER);
  await page.getByRole("button", { name: "Create vault" }).click();
  await confirmAccountPassword(page, "Create vault");
  const oldRecoveryKey = await saveRecoveryKit(page);

  await page.getByRole("button", { name: "New item" }).click();
  await page.getByRole("menuitem", { name: "Secure Note" }).click();
  const d = page.getByRole("dialog");
  await d.locator("#note-name").fill(NOTE.name);
  await d.locator("#note-content").fill(NOTE.content);
  await d.getByRole("button", { name: "Save" }).click();
  await expect(d).toBeHidden();

  // A second tab, unlocked with the same (old) key.
  const other = await context.newPage();
  await other.goto("/vault");
  await unlockWith(other, MASTER);
  await expect(other.getByText(NOTE.name)).toBeVisible();

  // Rotate from Settings.
  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page).toHaveURL(/\/vault\/settings$/);
  await page.getByRole("button", { name: "Rotate vault key" }).click();
  await page.locator("#rotate-master-password").fill(MASTER);
  await page.getByRole("button", { name: "Continue" }).click();
  await confirmAccountPassword(page, "Rotate key");
  await expect(
    page.getByText("Vault key rotated. Your old recovery key no longer works: save this new one.")
  ).toBeVisible({ timeout: 60_000 });
  const newRecoveryKey = (await page.getByTestId("recovery-key").textContent())?.trim() ?? "";
  expect(newRecoveryKey).toMatch(/^([A-Z2-7]{4}-){6}[A-Z2-7]{2}$/);
  expect(newRecoveryKey).not.toBe(oldRecoveryKey);
  await page.getByLabel("I have saved my recovery key somewhere safe.").check();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByText("Vault key rotated.", { exact: true })).toBeVisible();

  // The other tab held the old key: it locked.
  await expect(other).toHaveURL(/\/vault\/unlock$/);
  await other.close();

  // The same master password unlocks after a reload, and the note still opens.
  await page.goto("/vault");
  await unlockWith(page, MASTER);
  await page.getByTitle("View item").filter({ hasText: NOTE.name }).click();
  await expect(page.getByRole("dialog").getByText(NOTE.content)).toBeVisible();
  await page.keyboard.press("Escape");

  // The old recovery key no longer opens the vault; the new one does.
  await page.getByRole("button", { name: "Lock vault" }).click();
  await expect(page).toHaveURL(/\/vault\/unlock$/);
  await page.getByRole("button", { name: "Use recovery key" }).click();
  await page.locator("#recovery-key").fill(oldRecoveryKey);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("That recovery key doesn't unlock this vault.")).toBeVisible();
  await page.locator("#recovery-key").fill(newRecoveryKey);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(
    page.getByText("Recovery key accepted. Choose a new master password.")
  ).toBeVisible();
});
