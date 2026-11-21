import { expect, test, type Page } from "@playwright/test";
import { saveRecoveryKit } from "./recovery-kit";

// Passkey sign-in with Chrome's virtual authenticator (DevTools protocol): add a
// passkey in Settings, sign out, sign in with it. The vault stays locked.

const run = Date.now();
const ACCOUNT = { email: `e2e-passkey-${run}@test.local`, password: "Account-Pass-123!" };
const MASTER = "Passkey-Master-Pass-1!";

async function confirmAccountPassword(page: Page, buttonName: string) {
  const dialog = page.getByRole("dialog");
  await dialog.locator("#confirm-account-password").fill(ACCOUNT.password);
  await dialog.getByRole("button", { name: buttonName }).click();
}

async function signUpWithVault(page: Page) {
  await page.goto("/auth/signup");
  await page.locator("#name").fill("Passkey User");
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
}

test("add a passkey, then sign in with it; the vault still needs the master password", async ({
  page,
  context,
}) => {
  // A platform authenticator with user verification, like Touch ID or Windows Hello.
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      // WebAuthn PRF, for "Unlock with passkey".
      hasPrf: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });

  await signUpWithVault(page);

  // Settings → Passkeys (an in-app link: a reload would lock the vault). Needs
  // the account password first.
  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page).toHaveURL(/\/vault\/settings$/);
  await page.locator("#passkey-name").fill("Test laptop");
  await page.getByRole("button", { name: "Add a passkey" }).click();
  await confirmAccountPassword(page, "Continue");
  // (also listed under Recent activity)
  await expect(page.getByText("Passkey added").first()).toBeVisible();
  const list = page.getByRole("list", { name: "Your passkeys" });
  await expect(list.getByText("Test laptop")).toBeVisible();
  const { credentials } = await cdp.send("WebAuthn.getCredentials", { authenticatorId });
  expect(credentials).toHaveLength(1);
  expect(credentials[0]?.isResidentCredential).toBe(true);

  // Use it to unlock the vault: account password, then master password, then the passkey.
  await list.getByRole("button", { name: "Use Test laptop to unlock the vault" }).click();
  await confirmAccountPassword(page, "Continue");
  const masterDialog = page.getByRole("dialog");
  await masterDialog.getByLabel("Master password").fill(MASTER);
  await masterDialog.getByRole("button", { name: "Use passkey to unlock" }).click();
  await expect(page.getByText("Test laptop can now unlock your vault")).toBeVisible();
  await expect(list.getByText(/unlocks the vault/)).toBeVisible();

  // Lock, then unlock with the passkey: no master password typed.
  await page.getByRole("button", { name: "Lock vault" }).click();
  await expect(page).toHaveURL(/\/vault\/unlock$/);
  await page.getByRole("button", { name: "Unlock with passkey" }).click();
  await expect(page).toHaveURL(/\/vault$/);

  // The master password still works too.
  await page.getByRole("button", { name: "Lock vault" }).click();
  await page.locator("#masterPassword").fill(MASTER);
  await page.getByRole("button", { name: "Unlock vault" }).click();
  await expect(page).toHaveURL(/\/vault$/);
  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page).toHaveURL(/\/vault\/settings$/);

  // Sign out, then sign in with the passkey: no email, no account password.
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/auth\/signin/);
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await expect(page).toHaveURL(/\/vault\/unlock$/);
  // The account is signed in, but the vault is still locked behind the master password.
  await expect(page.locator("#masterPassword")).toBeVisible();
  await page.locator("#masterPassword").fill(MASTER);
  await page.getByRole("button", { name: "Unlock vault" }).click();
  await expect(page).toHaveURL(/\/vault$/);

  // The activity log shows the passkey events.
  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page).toHaveURL(/\/vault\/settings$/);
  await expect(page.getByText("Signed in with a passkey").first()).toBeVisible();
  await expect(page.getByText("Passkey added").first()).toBeVisible();

  // Removing it needs the account password again.
  await list.getByRole("button", { name: "Remove Test laptop" }).click();
  await confirmAccountPassword(page, "Remove passkey");
  await expect(page.getByText("Passkey removed").first()).toBeVisible();
  await expect(page.getByRole("list", { name: "Your passkeys" })).toHaveCount(0);
});

test("vault setup offers a passphrase and a passkey that unlocks the vault", async ({
  page,
  context,
}) => {
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      hasPrf: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });

  const email = `e2e-onboarding-${run}@test.local`;
  await page.goto("/auth/signup");
  await page.locator("#name").fill("Onboarding User");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(ACCOUNT.password);
  await page.locator("#confirmPassword").fill(ACCOUNT.password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/auth\/signin$/);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(ACCOUNT.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/vault\/setup$/);

  // "Suggest a passphrase": six random words, filled into both fields and rated Strong.
  await page.getByRole("button", { name: "Suggest a passphrase" }).click();
  const passphrase = (await page.getByTestId("suggested-passphrase").textContent()) ?? "";
  expect(passphrase).toMatch(/^[a-z]+(-[a-z]+){5,}$/);
  await expect(page.locator("#masterPassword")).toHaveValue(passphrase);
  await expect(page.locator("#confirmPassword")).toHaveValue(passphrase);
  await expect(page.getByRole("meter", { name: "Password strength: Strong" })).toBeVisible();
  await page.getByRole("button", { name: "Create vault" }).click();
  await confirmAccountPassword(page, "Create vault");

  // Recovery kit, then the passkey step: one tap adds a passkey that signs in and unlocks.
  await saveRecoveryKit(page, { passkeyStep: "stay" });
  await page.getByRole("button", { name: "Add a passkey" }).click();
  await expect(page.getByRole("heading", { name: "Passkey added" })).toBeVisible();
  await expect(page.getByText(/It signs you in and unlocks your vault/)).toBeVisible();
  await page.getByRole("button", { name: "Open my vault" }).click();
  await expect(page).toHaveURL(/\/vault$/);

  // Lock, then unlock with the passkey: no password typed.
  await page.getByRole("button", { name: "Lock vault" }).click();
  await expect(page).toHaveURL(/\/vault\/unlock$/);
  await page.getByRole("button", { name: "Unlock with passkey" }).click();
  await expect(page).toHaveURL(/\/vault$/);

  // The generated passphrase is a working master password too.
  await page.getByRole("button", { name: "Lock vault" }).click();
  await page.locator("#masterPassword").fill(passphrase);
  await page.getByRole("button", { name: "Unlock vault" }).click();
  await expect(page).toHaveURL(/\/vault$/);
});
