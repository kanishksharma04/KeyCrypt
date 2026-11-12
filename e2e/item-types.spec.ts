import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { saveRecoveryKit } from "./recovery-kit";

// SSH keys, payment cards and identities: create each in the vault, see it in
// the list (card numbers masked) and read it back in the detail panel.

const db = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL_TEST } } });

const run = Date.now();
const ACCOUNT = {
  email: `e2e-types-${run}@test.local`,
  password: "Types-Account-123!",
  master: "Types-Master-Pass-1!",
};
const SSH_PUBLIC_KEY =
  "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIHsWSZklbBUMUnxGPjDjMlwUAH4sX1kffb1/9Y5fv0bJ test@keycrypt";
const SSH_FINGERPRINT = "SHA256:BZs87rCBW24P5wETnuzfGAve7N+V4TxbUAU9Ler+f4U";
const CARD = {
  name: "Travel Visa",
  number: "4242 4242 4242 4242",
  cvv: "987",
  cardholder: "Jane Doe",
};

async function signUpWithVault(page: Page) {
  await page.goto("/auth/signup");
  await page.locator("#name").fill("Types User");
  await page.locator("#email").fill(ACCOUNT.email);
  await page.locator("#password").fill(ACCOUNT.password);
  await page.locator("#confirmPassword").fill(ACCOUNT.password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/auth\/signin$/);
  await page.locator("#email").fill(ACCOUNT.email);
  await page.locator("#password").fill(ACCOUNT.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/vault\/setup$/);
  await page.locator("#masterPassword").fill(ACCOUNT.master);
  await page.locator("#confirmPassword").fill(ACCOUNT.master);
  await page.getByRole("button", { name: "Create vault" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("#confirm-account-password").fill(ACCOUNT.password);
  await dialog.getByRole("button", { name: "Create vault" }).click();
  await saveRecoveryKit(page);
}

async function newItem(page: Page, menuLabel: string) {
  await page.getByRole("button", { name: "New item" }).click();
  await page.getByRole("menuitem", { name: menuLabel }).click();
  return page.getByRole("dialog");
}

async function save(page: Page) {
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
}

async function closeDialog(page: Page) {
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

test.afterAll(async () => {
  await db.$disconnect();
});

test("SSH key, payment card and identity items", async ({ page }) => {
  await signUpWithVault(page);

  // SSH key: the fingerprint is computed in the browser as the key is pasted.
  let dialog = await newItem(page, "SSH key");
  await dialog.locator("#ssh-name").fill("Work laptop");
  await dialog.locator("#ssh-public-key").fill(SSH_PUBLIC_KEY);
  await expect(dialog.getByTestId("ssh-fingerprint")).toContainText(SSH_FINGERPRINT);
  await dialog.locator("#ssh-passphrase").fill("ssh-passphrase-secret");
  await save(page);

  // Payment card: brand from the number, expiry normalised.
  dialog = await newItem(page, "Payment card");
  await dialog.locator("#card-name").fill(CARD.name);
  await dialog.locator("#card-cardholder").fill(CARD.cardholder);
  await dialog.locator("#card-number").fill(CARD.number);
  await expect(dialog.getByText("Visa", { exact: true })).toBeVisible();
  await dialog.locator("#card-expiry").fill("4/2029");
  await dialog.locator("#card-cvv").fill(CARD.cvv);
  await save(page);

  // Identity.
  dialog = await newItem(page, "Identity");
  await dialog.locator("#identity-name").fill("Personal");
  await dialog.locator("#identity-full-name").fill("Jane Doe");
  await dialog.locator("#identity-email").fill("jane@example.test");
  await dialog.locator("#identity-city").fill("London");
  await save(page);

  // The list shows the card masked: brand, last four digits, expiry.
  const cardRow = page.getByTitle("View item").filter({ hasText: CARD.name });
  await expect(cardRow).toContainText("Visa · •••• 4242 · exp 04/29");
  await expect(page.getByText(CARD.number)).toHaveCount(0);
  await expect(page.getByTitle("View item").filter({ hasText: "Work laptop" })).toContainText(
    SSH_FINGERPRINT
  );

  // The detail panel masks the number until revealed.
  await cardRow.click();
  const view = page.getByRole("dialog");
  await expect(view.getByText("•••• 4242")).toBeVisible();
  await view.getByTitle("Reveal").first().click();
  await expect(view.getByText(CARD.number)).toBeVisible();
  await expect(view.getByText("04/29")).toBeVisible();
  await closeDialog(page);

  await page.getByTitle("View item").filter({ hasText: "Personal" }).click();
  await expect(page.getByRole("dialog").getByText("jane@example.test")).toBeVisible();
  await expect(page.getByRole("dialog").getByText("London")).toBeVisible();
  await closeDialog(page);

  // Search finds the card by its last four digits.
  await page.getByLabel("Search vault items").fill("4242");
  await expect(page.getByTitle("View item")).toHaveCount(1);
  await page.getByLabel("Search vault items").fill("");

  // The server has the types in plain text, and only ciphertext otherwise.
  const rows = await db.vaultItem.findMany({
    where: { user: { email: ACCOUNT.email } },
    select: { type: true, name: true, ciphertext: true },
  });
  expect(rows.map((r) => r.type).sort()).toEqual(["IDENTITY", "PAYMENT_CARD", "SSH_KEY"]);
  const stored = JSON.stringify(rows);
  for (const plaintext of ["4242", "Jane Doe", "ssh-passphrase-secret", "Travel Visa", "London"]) {
    expect(stored).not.toContain(plaintext);
  }
});
