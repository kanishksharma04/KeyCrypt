import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { chromium, expect, test, type BrowserContext, type Page } from "@playwright/test";
import { testDb } from "../db";
import { saveRecoveryKit } from "../recovery-kit";

// The extension checks the vault manifest (extension/src/integrity.ts) the way
// the web app does: an untouched vault shows no warning; an item the server
// stops serving behind the manifest's back makes the popup warn.

const db = testDb();
const run = Date.now();
const ACCOUNT = { email: `e2e-ext-integrity-${run}@test.local`, password: "Account-Pass-123!" };
const MASTER = "Extension-Master-1!";
const LOGINS = [
  { name: "Kept login", username: "kept", password: "Kept-Pa55!", url: "https://kept.example.com" },
  {
    name: "Hidden login",
    username: "hidden",
    password: "Hidden-Pa55!",
    url: "https://hidden.example.com",
  },
];

let context: BrowserContext;
const extensionId = () => process.env.KEYCRYPT_E2E_EXTENSION_ID!;

test.beforeAll(async () => {
  const dir = process.env.KEYCRYPT_E2E_EXTENSION_DIR!;
  context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "kc-ext-")), {
    channel: "chromium",
    headless: true,
    args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`],
  });
});

test.afterAll(async () => {
  await context?.close();
  await db.$disconnect();
});

async function openPopup(): Promise<Page> {
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId()}/popup.html`);
  return popup;
}

test("warns in the popup when the server hides an item from the manifest", async ({ baseURL }) => {
  // Choose the server, then sign up and create the vault in the web app.
  let popup = await openPopup();
  await popup.getByRole("button", { name: "Continue" }).click();
  await expect(popup.getByText("You're not signed in to KeyCrypt in this browser.")).toBeVisible();
  await popup.close();

  const app = await context.newPage();
  await app.goto(`${baseURL}/auth/signup`);
  await app.locator("#name").fill("Integrity User");
  await app.locator("#email").fill(ACCOUNT.email);
  await app.locator("#password").fill(ACCOUNT.password);
  await app.locator("#confirmPassword").fill(ACCOUNT.password);
  await app.getByRole("button", { name: "Create account" }).click();
  await expect(app).toHaveURL(/\/auth\/signin$/);
  await app.locator("#email").fill(ACCOUNT.email);
  await app.locator("#password").fill(ACCOUNT.password);
  await app.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(app).toHaveURL(/\/vault\/setup$/);
  await app.locator("#masterPassword").fill(MASTER);
  await app.locator("#confirmPassword").fill(MASTER);
  await app.getByRole("button", { name: "Create vault" }).click();
  const confirm = app.getByRole("dialog");
  await confirm.locator("#confirm-account-password").fill(ACCOUNT.password);
  await confirm.getByRole("button", { name: "Create vault" }).click();
  await saveRecoveryKit(app);
  for (const login of LOGINS) {
    await app.getByRole("button", { name: "New item" }).click();
    await app.getByRole("menuitem", { name: "Login" }).click();
    const d = app.getByRole("dialog");
    await d.locator("#item-name").fill(login.name);
    await d.locator("#item-username").fill(login.username);
    await d.locator("#item-password").fill(login.password);
    await d.locator("#item-url").fill(login.url);
    await d.getByRole("button", { name: "Save" }).click();
    await expect(d).toBeHidden();
  }

  // Untouched: unlocked, and no warning.
  popup = await openPopup();
  await popup.locator("#master-password").fill(MASTER);
  await popup.getByRole("button", { name: "Unlock" }).click();
  await expect(popup.getByText("Logins can be filled on https:// pages.")).toBeVisible();
  await expect(popup.getByRole("alert", { name: "Vault integrity warning" })).toHaveCount(0);
  await popup.close();

  // The server moves one login to Trash without the browser (no manifest update),
  // so the extension no longer receives it.
  const user = await db.user.findUniqueOrThrow({ where: { email: ACCOUNT.email } });
  const items = await db.vaultItem.findMany({
    where: { userId: user.id, type: "LOGIN" },
    orderBy: { createdAt: "asc" },
  });
  expect(items).toHaveLength(2);
  await db.vaultItem.update({ where: { id: items[1]!.id }, data: { deletedAt: new Date() } });

  popup = await openPopup();
  const warning = popup.getByRole("alert", { name: "Vault integrity warning" });
  await expect(warning).toBeVisible();
  await expect(warning).toContainText("Your vault may have been changed on the server.");
  await expect(warning).toContainText("1 item doesn't match what was last saved in KeyCrypt.");
  await expect(warning.getByRole("button", { name: "Open KeyCrypt" })).toBeVisible();
  await popup.close();
});
