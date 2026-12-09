import { resolve } from "path";
import { expect, test, type Page } from "@playwright/test";
import { saveRecoveryKit } from "./recovery-kit";

// Settings → Import: files are parsed and encrypted in the browser, previewed,
// then saved in batches. The imported items decrypt in the vault list.

const FIXTURES = resolve(__dirname, "../src/features/vault/import/__tests__/fixtures");
const run = Date.now();
const ACCOUNT = { email: `e2e-import-${run}@test.local`, password: "Account-Pass-123!" };
const MASTER = "Import-Master-Pass-1!";

async function confirmAccountPassword(page: Page, buttonName: string) {
  const dialog = page.getByRole("dialog");
  await dialog.locator("#confirm-account-password").fill(ACCOUNT.password);
  await dialog.getByRole("button", { name: buttonName }).click();
}

test("imports Chrome CSV and a KeyCrypt export, and every item decrypts", async ({ page }) => {
  await page.goto("/auth/signup");
  await page.locator("#name").fill("Import User");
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
  await saveRecoveryKit(page);

  // ── Chrome CSV: format detected, preview with a skipped row ────────────────
  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page).toHaveURL(/\/vault\/settings$/);
  // A migration guide per app, linked from the dialog.
  const guides = page.getByRole("list", { name: "Export guides" }).getByRole("link");
  await expect(guides).toHaveText([
    "How to export from Bitwarden",
    "How to export from 1Password",
    "How to export from LastPass",
    "How to export from KeePass",
    "How to export from Chrome or Edge",
  ]);
  await expect(guides.last()).toHaveAttribute("href", /\/docs\/migrate\/chrome\.md$/);
  await page.locator("#import-file").setInputFiles(resolve(FIXTURES, "chrome.csv"));
  await expect(page.locator("#import-format")).toHaveValue("chrome-csv");
  await page.getByRole("button", { name: "Preview import" }).click();
  await expect(page.getByText("Ready to import 2 items: 2 logins.")).toBeVisible();
  await expect(page.getByRole("list", { name: "Skipped rows" })).toHaveText("Row 3: No password");
  const saved: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST") saved.push(r.postData() ?? "");
  });
  await page.getByRole("button", { name: "Import 2 items" }).click();
  await expect(page.getByText("Imported 2 items.")).toBeVisible();
  // Nothing in plain text was posted.
  expect(saved.join("\n")).not.toContain("G00gle-pw");
  expect(saved.join("\n")).not.toContain("accounts.google.com");

  // ── KeyCrypt encrypted export: needs its export password ───────────────────
  await page.locator("#import-file").setInputFiles(resolve(FIXTURES, "keycrypt-export.json"));
  await expect(page.locator("#import-format")).toHaveValue("keycrypt-export");
  await page.locator("#import-export-password").fill("wrong-password-123");
  await page.getByRole("button", { name: "Preview import" }).click();
  await expect(page.getByText("Wrong export password, or the file is damaged.")).toBeVisible();
  await page.locator("#import-export-password").fill("fixture-export-password");
  await page.getByRole("button", { name: "Preview import" }).click();
  await expect(
    page.getByText("Ready to import 4 items: 1 login, 1 secure note, 1 API key, 1 Wi-Fi password.")
  ).toBeVisible();
  await page.getByRole("button", { name: "Import 4 items" }).click();
  await expect(page.getByText("Imported 4 items.")).toBeVisible();

  // ── The vault lists and decrypts all six ───────────────────────────────────
  await page.getByRole("link", { name: "Vault", exact: true }).click();
  await expect(page.getByText("6 items")).toBeVisible();
  for (const name of [
    "accounts.google.com",
    "example.test",
    "GitHub",
    "Recovery codes",
    "OpenWeather",
    "Home WiFi",
  ]) {
    await expect(
      page.getByTitle("View item").filter({ has: page.getByText(name, { exact: true }) })
    ).toBeVisible();
  }
  await page
    .getByTitle("View item")
    .filter({ has: page.getByText("example.test", { exact: true }) })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("jane", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Reveal" }).click();
  await expect(dialog.getByText("pw,with,commas", { exact: true })).toBeVisible();
});

test("imports a password-protected Bitwarden export and a KeePass database", async ({ page }) => {
  test.setTimeout(180_000);
  const email = `e2e-import-enc-${run}@test.local`;
  await page.goto("/auth/signup");
  await page.locator("#name").fill("Import User");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(ACCOUNT.password);
  await page.locator("#confirmPassword").fill(ACCOUNT.password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/auth\/signin$/);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(ACCOUNT.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/vault\/setup$/);
  await page.locator("#masterPassword").fill(MASTER);
  await page.locator("#confirmPassword").fill(MASTER);
  await page.getByRole("button", { name: "Create vault" }).click();
  await confirmAccountPassword(page, "Create vault");
  await saveRecoveryKit(page);
  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page).toHaveURL(/\/vault\/settings$/);

  // ── Bitwarden, password protected (Argon2id) ───────────────────────────────
  await page
    .locator("#import-file")
    .setInputFiles(resolve(FIXTURES, "bitwarden-protected-argon2id.json"));
  await expect(page.locator("#import-format")).toHaveValue("bitwarden-encrypted-json");
  await page.locator("#import-export-password").fill("not the password");
  await page.getByRole("button", { name: "Preview import" }).click();
  await expect(page.getByText("Wrong password for this Bitwarden export.")).toBeVisible();
  await page.locator("#import-export-password").fill("bitwarden-fixture-password ✓");
  await page.getByRole("button", { name: "Preview import" }).click();
  await expect(page.getByText(/^Ready to import 7 items/)).toBeVisible();
  await page.getByRole("button", { name: "Import 7 items" }).click();
  await expect(page.getByText("Imported 7 items.")).toBeVisible();

  // ── KeePass (.kdbx) ─────────────────────────────────────────────────────────
  await page.locator("#import-file").setInputFiles(resolve(FIXTURES, "keepass.kdbx"));
  await expect(page.locator("#import-format")).toHaveValue("keepass-kdbx");
  await expect(page.getByText("Database password")).toBeVisible();
  await page.locator("#import-export-password").fill("keepass-fixture-password");
  await page.getByRole("button", { name: "Preview import" }).click();
  await expect(page.getByText("Ready to import 4 items: 3 logins, 1 secure note.")).toBeVisible();
  await page.getByRole("button", { name: "Import 4 items" }).click();
  await expect(page.getByText("Imported 4 items.")).toBeVisible();

  // ── All eleven decrypt, and the vault check is quiet ───────────────────────
  await page.getByRole("link", { name: "Vault", exact: true }).click();
  await expect(page.getByText("11 items")).toBeVisible();
  await page
    .getByTitle("View item")
    .filter({ has: page.getByText("Router admin", { exact: true }) })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Reveal" }).click();
  await expect(dialog.getByText("r0uter!", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await page
    .getByTitle("View item")
    .filter({ has: page.getByText("GitHub", { exact: true }) })
    .click();
  await expect(page.getByRole("dialog").getByText("octocat", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("integrity-warning")).toHaveCount(0);
});
