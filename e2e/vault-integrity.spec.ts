import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { saveRecoveryKit } from "./recovery-kit";

// The vault manifest (docs/adr/0003-vault-integrity.md) against a server that
// lies: each test changes the database directly, as a compromised server
// could, and the vault shows a warning after the next unlock.

const db = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL_TEST } } });
const run = Date.now();
const ACCOUNT_PASSWORD = "Account-Pass-123!";
const MASTER = "Integrity-Master-Pass-1!";

test.afterAll(async () => {
  await db.$disconnect();
});

async function signUpWithNotes(page: Page, tag: string, notes: string[]): Promise<string> {
  const email = `e2e-integrity-${tag}-${run}@test.local`;
  await page.goto("/auth/signup");
  await page.locator("#name").fill("Integrity User");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(ACCOUNT_PASSWORD);
  await page.locator("#confirmPassword").fill(ACCOUNT_PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/auth\/signin$/);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(ACCOUNT_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/vault\/setup$/);
  await page.locator("#masterPassword").fill(MASTER);
  await page.locator("#confirmPassword").fill(MASTER);
  await page.getByRole("button", { name: "Create vault" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("#confirm-account-password").fill(ACCOUNT_PASSWORD);
  await dialog.getByRole("button", { name: "Create vault" }).click();
  await saveRecoveryKit(page);

  for (const name of notes) {
    await page.getByRole("button", { name: "New item" }).click();
    await page.getByRole("menuitem", { name: "Secure Note" }).click();
    const d = page.getByRole("dialog");
    await d.locator("#note-name").fill(name);
    await d.locator("#note-content").fill(`${name} v1`);
    await d.getByRole("button", { name: "Save" }).click();
    await expect(d).toBeHidden();
  }
  return email;
}

/** A reload locks the vault: unlock, then the vault page checks its rows. */
async function reloadAndUnlock(page: Page) {
  await page.goto("/vault");
  await expect(page).toHaveURL(/\/vault\/unlock$/);
  await page.locator("#masterPassword").fill(MASTER);
  await page.getByRole("button", { name: "Unlock vault" }).click();
  await expect(page).toHaveURL(/\/vault$/);
}

async function itemsOf(email: string) {
  return db.vaultItem.findMany({ where: { user: { email } }, orderBy: { createdAt: "asc" } });
}

test("an untouched vault shows no warning", async ({ page }) => {
  await signUpWithNotes(page, "clean", ["Alpha", "Bravo"]);
  await reloadAndUnlock(page);
  await expect(page.getByText("Bravo")).toBeVisible();
  // The check runs after the list loads; give it a moment to (not) speak up.
  await page.waitForTimeout(1500);
  await expect(page.getByTestId("integrity-warning")).toHaveCount(0);
});

test("a hidden item is reported", async ({ page }) => {
  const email = await signUpWithNotes(page, "hide", ["Alpha", "Bravo"]);
  const [, bravo] = await itemsOf(email);
  await db.vaultItem.delete({ where: { id: bravo!.id } });

  await reloadAndUnlock(page);
  const warning = page.getByTestId("integrity-warning");
  await expect(warning).toContainText("Your vault doesn't match what you saved");
  await expect(warning).toContainText("An item is missing.");
});

test("an item rolled back to an older version is reported", async ({ page }) => {
  const email = await signUpWithNotes(page, "rollback", ["Alpha"]);
  const [before] = await itemsOf(email);

  // Edit the note: v1 → v2.
  await page.getByTitle("View item").filter({ hasText: "Alpha" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Edit" }).click();
  const d = page.getByRole("dialog");
  await d.locator("#note-content").fill("Alpha v2");
  await d.getByRole("button", { name: "Save" }).click();
  await expect(d).toBeHidden();

  // The server serves the old ciphertext again (it still decrypts: same row).
  await db.vaultItem.update({
    where: { id: before!.id },
    data: { ciphertext: before!.ciphertext, iv: before!.iv },
  });

  await reloadAndUnlock(page);
  await expect(page.getByTestId("integrity-warning")).toContainText(
    "An item was changed outside KeyCrypt (contents)."
  );
});

test("a flipped favourite is reported", async ({ page }) => {
  const email = await signUpWithNotes(page, "favourite", ["Alpha"]);
  const [alpha] = await itemsOf(email);
  await db.vaultItem.update({ where: { id: alpha!.id }, data: { favorite: true } });

  await reloadAndUnlock(page);
  await expect(page.getByTestId("integrity-warning")).toContainText(
    "An item was changed outside KeyCrypt (favourite)."
  );
});
