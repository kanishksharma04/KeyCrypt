import { expect, type Page } from "@playwright/test";

/**
 * After vault setup the recovery kit is shown once. Read the key, confirm it
 * was saved and continue. The next step offers a passkey: by default it is
 * skipped and the test lands in the vault; with `{ passkeyStep: "stay" }` the
 * page is left on that step. Returns the recovery key text.
 */
export async function saveRecoveryKit(
  page: Page,
  { passkeyStep = "skip" }: { passkeyStep?: "skip" | "stay" } = {}
): Promise<string> {
  await expect(page.getByRole("heading", { name: "Save your recovery key" })).toBeVisible();
  const key = (await page.getByTestId("recovery-key").textContent())?.trim() ?? "";
  expect(key).toMatch(/^([A-Z2-7]{4}-){6}[A-Z2-7]{2}$/);
  const next = page.getByRole("button", { name: "Continue" });
  await expect(next).toBeDisabled(); // until the user confirms they saved it
  await page.getByLabel("I have saved my recovery key somewhere safe.").check();
  await next.click();
  await expect(
    page.getByRole("heading", { name: "Sign in and unlock with a passkey" })
  ).toBeVisible();
  if (passkeyStep === "skip") {
    await page.getByRole("button", { name: "Skip for now" }).click();
    await expect(page).toHaveURL(/\/vault$/);
  }
  return key;
}
