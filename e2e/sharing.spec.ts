import { expect, test, type Browser, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { saveRecoveryKit } from "./recovery-kit";
import { generateSigningKeyPair, generateVaultKey, sealShare, signShare } from "../src/lib/crypto";

// Read-only sharing between two accounts, each in its own browser context:
// Bob turns sharing on, Alice (who must turn it on too) shares a login with him
// after comparing his key fingerprint, Bob reads it read-only from a verified
// sender, Alice revokes and Bob loses it. A share the server forges shows as
// unverified.

const db = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL_TEST } } });

const run = Date.now();
const ALICE = {
  name: "Alice Owner",
  email: `e2e-share-alice-${run}@test.local`,
  password: "Alice-Account-123!",
  master: "Alice-Master-Pass-1!",
};
const BOB = {
  name: "Bob Recipient",
  email: `e2e-share-bob-${run}@test.local`,
  password: "Bob-Account-Pass-123!",
  master: "Bob-Master-Pass-1!",
};
const LOGIN = { name: "Shared bank", username: "alice@bank", password: "Shared-Secret-Pw-42!" };

async function signUpWithVault(browser: Browser, user: typeof ALICE): Promise<Page> {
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

test.afterAll(async () => {
  await db.$disconnect();
});

test("share a login read-only, then revoke it", async ({ browser }) => {
  // Bob turns sharing on and notes his key fingerprint.
  const bob = await signUpWithVault(browser, BOB);
  await goTo(bob, "Settings", /\/vault\/settings$/);
  await bob.getByRole("button", { name: "Turn on sharing" }).click();
  const bobFingerprint = bob.getByRole("note", { name: "Your sharing key fingerprint" });
  await expect(bobFingerprint).toHaveText(/^([0-9A-F]{4}){16}$/);
  const fingerprint = (await bobFingerprint.textContent()) ?? "";

  // Alice stores a login and shares it with Bob, after comparing fingerprints.
  const alice = await signUpWithVault(browser, ALICE);
  await alice.getByRole("button", { name: "New item" }).click();
  await alice.getByRole("menuitem", { name: "Login" }).click();
  const form = alice.getByRole("dialog");
  await form.locator("#item-name").fill(LOGIN.name);
  await form.locator("#item-username").fill(LOGIN.username);
  await form.locator("#item-password").fill(LOGIN.password);
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toBeHidden();

  // Sharing needs Alice's own sharing (and signing) key.
  await alice.getByTitle("View item").filter({ hasText: LOGIN.name }).click();
  await alice.getByRole("dialog").getByRole("button", { name: "Share" }).click();
  let share = alice.getByRole("dialog");
  await share.locator("#share-email").fill(BOB.email);
  await share.getByRole("button", { name: "Continue" }).click();
  await share.getByRole("button", { name: "Share read-only" }).click();
  await expect(share.getByText("Turn on sharing in Settings before sharing items.")).toBeVisible();
  await alice.keyboard.press("Escape");
  await expect(alice.getByRole("dialog")).toHaveCount(0);
  await goTo(alice, "Settings", /\/vault\/settings$/);
  await alice.getByRole("button", { name: "Turn on sharing" }).click();
  const aliceNote = alice.getByRole("note", { name: "Your sharing key fingerprint" });
  await expect(aliceNote).toHaveText(/^([0-9A-F]{4}){16}$/);
  const aliceFingerprint = (await aliceNote.textContent()) ?? "";
  await goTo(alice, "Vault", /\/vault$/);

  await alice.getByTitle("View item").filter({ hasText: LOGIN.name }).click();
  await alice.getByRole("dialog").getByRole("button", { name: "Share" }).click();
  share = alice.getByRole("dialog");
  await expect(share.getByRole("heading", { name: `Share “${LOGIN.name}”` })).toBeVisible();
  await share.locator("#share-email").fill(BOB.email.toUpperCase());
  await share.getByRole("button", { name: "Continue" }).click();
  await expect(share.getByRole("note", { name: "Recipient's key fingerprint" })).toHaveText(
    fingerprint
  );
  await share.getByRole("button", { name: "Share read-only" }).click();
  await expect(alice.getByText(`Shared with ${BOB.email}`)).toBeVisible();
  await expect(share.getByRole("list", { name: "Shared with" })).toContainText(BOB.email);

  // The server only has ciphertext.
  const row = await db.sharedItem.findFirstOrThrow({ where: { recipient: { email: BOB.email } } });
  expect(JSON.stringify(row)).not.toContain(LOGIN.password);
  expect(JSON.stringify(row)).not.toContain(LOGIN.name);

  // Bob sees it under "Shared", read-only.
  await goTo(bob, "Shared", /\/vault\/shared$/);
  const list = bob.getByRole("list", { name: "Shared with me" });
  await expect(list).toContainText(LOGIN.name);
  await expect(list).toContainText(`from ${ALICE.name} (${ALICE.email})`);
  await expect(list).toContainText("Verified sender");
  await list.getByRole("button", { name: "View" }).click();
  const view = bob.getByRole("dialog");
  // The fingerprint Bob sees is the one Alice sees in her Settings.
  const senderFingerprint = (await view.getByTestId("sender-fingerprint").textContent()) ?? "";
  expect(senderFingerprint.replace(/\s/g, "")).toBe(aliceFingerprint);
  await expect(view.getByRole("heading", { name: LOGIN.name })).toBeVisible();
  await expect(view.getByText(/read-only/)).toBeVisible();
  await expect(view.getByText(LOGIN.username)).toBeVisible();
  await view.getByTitle("Reveal").click();
  await expect(view.getByText(LOGIN.password)).toBeVisible();
  await expect(view.getByRole("button", { name: "Edit" })).toHaveCount(0);
  await expect(view.getByRole("button", { name: "Share" })).toHaveCount(0);
  await expect(view.getByRole("button", { name: "Move to Trash" })).toHaveCount(0);
  await bob.keyboard.press("Escape");
  await expect(bob.getByRole("dialog")).toHaveCount(0);

  // Alice revokes; Bob loses access.
  await share.getByRole("button", { name: `Stop sharing with ${BOB.email}` }).click();
  await expect(alice.getByText(`${BOB.email} no longer has access`)).toBeVisible();
  await expect(share.getByText("Only you.")).toBeVisible();

  await goTo(bob, "Vault", /\/vault$/);
  await goTo(bob, "Shared", /\/vault\/shared$/);
  await expect(bob.getByText("Nothing shared with you yet")).toBeVisible();
  expect(await db.sharedItem.count({ where: { recipient: { email: BOB.email } } })).toBe(0);

  // The server forges a share "from Alice": it can encrypt for Bob's public key,
  // but can't sign with Alice's key. Bob reads it, marked as unverified.
  const bobUser = await db.user.findFirstOrThrow({
    where: { email: BOB.email },
    include: { sharingKeyPair: true },
  });
  const aliceUser = await db.user.findFirstOrThrow({ where: { email: ALICE.email } });
  const aliceItem = await db.vaultItem.findFirstOrThrow({ where: { userId: aliceUser.id } });
  const forgedId = crypto.randomUUID();
  const ctx = { shareId: forgedId, ownerId: aliceUser.id, recipientId: bobUser.id, type: "LOGIN" };
  const sealed = await sealShare(
    {
      name: "Forged bank",
      secret: { username: "x", password: "attacker-chosen", url: "", notes: "" },
    },
    bobUser.sharingKeyPair!.publicKey,
    ctx
  );
  const { privateKey: serverKey } = await generateSigningKeyPair(
    await generateVaultKey(),
    aliceUser.id
  );
  await db.sharedItem.create({
    data: {
      id: forgedId,
      ownerId: aliceUser.id,
      recipientId: bobUser.id,
      itemId: aliceItem.id,
      type: "LOGIN",
      ...sealed,
      signature: await signShare(sealed, ctx, serverKey),
    },
  });
  await goTo(bob, "Vault", /\/vault$/);
  await goTo(bob, "Shared", /\/vault\/shared$/);
  const forged = bob.getByRole("list", { name: "Shared with me" });
  await expect(forged).toContainText("Forged bank");
  await expect(forged).toContainText("Unverified sender");
  await expect(forged).not.toContainText("Verified sender");
  await forged.getByRole("button", { name: "View" }).click();
  await expect(
    bob
      .getByRole("dialog")
      .getByText(/The signature doesn't match: this may not come from the person shown/)
  ).toBeVisible();
});
