import { expect, test, type Browser, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { saveRecoveryKit } from "./recovery-kit";

// Families: Alice creates a shared vault and adds Bob (editor) and Carol
// (viewer) after comparing fingerprints. Bob adds a login; Carol sees it,
// read-only. The server stores only ciphertext (ADR 0005).

const db = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL_TEST } } });
const run = Date.now();
const person = (name: string) => ({
  name,
  email: `e2e-family-${name.toLowerCase()}-${run}@test.local`,
  password: `${name}-Account-Pass-1!`,
  master: `${name}-Master-Pass-1!`,
});
const ALICE = person("Alice");
const BOB = person("Bob");
const CAROL = person("Carol");

test.afterAll(async () => {
  await db.$disconnect();
});

async function signUpWithSharing(browser: Browser, user: typeof ALICE): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto("/auth/signup");
  await page.locator("#name").fill(user.name);
  await page.locator("#email").fill(user.email);
  await page.locator("#password").fill(user.password);
  await page.locator("#confirmPassword").fill(user.password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/auth\/signin$/);
  await page.locator("#email").fill(user.email);
  await page.locator("#password").fill(user.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/vault\/setup$/);
  await page.locator("#masterPassword").fill(user.master);
  await page.locator("#confirmPassword").fill(user.master);
  await page.getByRole("button", { name: "Create vault" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("#confirm-account-password").fill(user.password);
  await dialog.getByRole("button", { name: "Create vault" }).click();
  await saveRecoveryKit(page);
  await goTo(page, "Settings", /\/vault\/settings$/);
  await page.getByRole("button", { name: "Turn on sharing" }).click();
  await expect(page.getByRole("note", { name: "Your sharing key fingerprint" })).toHaveText(
    /^([0-9A-F]{4}){16}$/
  );
  return page;
}

/** In-app navigation (a reload would lock the vault). */
async function goTo(page: Page, link: string, url: RegExp) {
  await page
    .getByRole("navigation", { name: "Vault navigation" })
    .getByRole("link", { name: link })
    .click();
  await expect(page).toHaveURL(url);
}

test("a family vault: owner, editor and viewer", async ({ browser }) => {
  test.setTimeout(240_000);
  const alice = await signUpWithSharing(browser, ALICE);
  const bob = await signUpWithSharing(browser, BOB);
  const carol = await signUpWithSharing(browser, CAROL);
  const bobFingerprint =
    (await bob.getByRole("note", { name: "Your sharing key fingerprint" }).textContent()) ?? "";

  // Alice creates the vault and adds Bob as editor and Carol as viewer.
  await goTo(alice, "Families", /\/vault\/families$/);
  await alice.locator("#shared-vault-name").fill("Family");
  await alice.getByRole("button", { name: "Create" }).click();
  const vault = alice.getByRole("region", { name: "Shared vault Family" });
  await expect(vault).toBeVisible();
  for (const [p, role] of [
    [BOB, "EDITOR"],
    [CAROL, "VIEWER"],
  ] as const) {
    await vault.getByPlaceholder("Add a member by email").fill(p.email);
    await vault.getByRole("button", { name: "Find" }).click();
    const fingerprint = vault.getByRole("note", { name: "New member's key fingerprint" });
    await expect(fingerprint).toHaveText(/^([0-9A-F]{4}){16}$/);
    if (p === BOB) await expect(fingerprint).toHaveText(bobFingerprint);
    await vault.getByLabel("Role", { exact: true }).selectOption(role);
    await vault.getByRole("button", { name: `Add ${p.email}` }).click();
    await expect(alice.getByText("Member added")).toBeVisible();
    await expect(vault.getByText(`${p.name} (${p.email})`)).toBeVisible();
  }

  // Bob (editor) adds a login.
  await goTo(bob, "Families", /\/vault\/families$/);
  const bobVault = bob.getByRole("region", { name: "Shared vault Family" });
  await bobVault.getByRole("button", { name: "Add item" }).click();
  await bobVault.locator("#shared-item-name").fill("Netflix");
  await bobVault.locator("#shared-item-username").fill("family@example.test");
  await bobVault.locator("#shared-item-password").fill("Stream-Pass-42!");
  await bobVault.getByRole("button", { name: "Save" }).click();
  await expect(bob.getByText("Item added")).toBeVisible();
  await expect(bobVault.getByText("Netflix")).toBeVisible();

  // The server has only ciphertext.
  const rows = JSON.stringify(await db.sharedVaultItem.findMany());
  expect(rows).not.toContain("Netflix");
  expect(rows).not.toContain("Stream-Pass-42!");

  // Carol (viewer) sees it, read-only.
  await goTo(carol, "Families", /\/vault\/families$/);
  const carolVault = carol.getByRole("region", { name: "Shared vault Family" });
  await expect(carolVault.getByText("You're viewer")).toBeVisible();
  await expect(carolVault.getByRole("button", { name: "Add item" })).toHaveCount(0);
  await carolVault.getByRole("button", { name: "View" }).click();
  const view = carol.getByRole("dialog");
  await expect(view.getByText("family@example.test")).toBeVisible();
  await view.getByTitle("Reveal").click();
  await expect(view.getByText("Stream-Pass-42!")).toBeVisible();
  await expect(view.getByText("only editors can change it")).toBeVisible();
  await expect(view.getByRole("button", { name: "Edit" })).toHaveCount(0);
  await expect(view.getByRole("button", { name: "Move to Trash" })).toHaveCount(0);
  await carol.keyboard.press("Escape");

  // Carol leaves; the vault is gone from her list.
  await carolVault.getByRole("button", { name: "Leave this vault" }).click();
  await expect(carol.getByText("You left the vault")).toBeVisible();
  await expect(carol.getByText("No shared vaults yet")).toBeVisible();
});
