import { expect, test, type Page } from "@playwright/test";
import { saveRecoveryKit } from "./recovery-kit";

// The main flows on a phone (projects "iphone" and "pixel" in playwright.config.ts):
// sign up, create the vault, add a login, copy from the list, open the
// full-screen details, move around with the bottom tabs, lock and unlock.

const MASTER = "Mobile-Master-Pass-1!";
const PASSWORD = "Mobile-Account-Pass-1!";

/**
 * Nothing wider than the phone's screen (no sideways scrolling). Compared with
 * screen.width: when content overflows, mobile Chrome widens the layout
 * viewport, so innerWidth grows with it and would hide the problem.
 */
async function expectNoSidewaysScroll(page: Page) {
  const { scroll, width } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    width: window.screen.width,
  }));
  expect(scroll).toBeLessThanOrEqual(width);
}

/** At least 44×44 CSS pixels (layout size, so an opening animation doesn't count). */
async function expectTouchTarget(page: Page, locator: ReturnType<Page["locator"]>) {
  await expect(locator).toBeVisible();
  const size = await locator.evaluate((el: HTMLElement) => ({
    width: el.offsetWidth,
    height: el.offsetHeight,
  }));
  expect(size.height).toBeGreaterThanOrEqual(44);
  expect(size.width).toBeGreaterThanOrEqual(44);
}

test("main flows on a phone", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const email = `e2e-mobile-${testInfo.project.name}-${Date.now()}@test.local`;

  await page.goto("/auth/signup");
  await expectNoSidewaysScroll(page);
  await page.locator("#name").fill("Phone User");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(PASSWORD);
  await page.locator("#confirmPassword").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/auth\/signin$/);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/vault\/setup$/);
  await page.locator("#masterPassword").fill(MASTER);
  await page.locator("#confirmPassword").fill(MASTER);
  await page.getByRole("button", { name: "Create vault" }).click();
  const confirm = page.getByRole("dialog");
  await confirm.locator("#confirm-account-password").fill(PASSWORD);
  await confirm.getByRole("button", { name: "Create vault" }).click();
  await saveRecoveryKit(page);

  // Bottom tabs, in thumb reach, with touch-sized targets.
  const tabs = page.getByRole("navigation", { name: "Vault navigation" });
  await expect(tabs.getByRole("link")).toHaveCount(6);
  const tabsBox = await tabs.boundingBox();
  const viewport = page.viewportSize()!;
  expect(tabsBox!.y + tabsBox!.height).toBeGreaterThan(viewport.height - 2);
  await expectTouchTarget(page, tabs.getByRole("link", { name: "Settings" }));
  await expectTouchTarget(page, page.getByRole("button", { name: "Lock vault" }));

  // The install offer: iOS gets the Share-sheet steps; "Not now" hides it.
  if (testInfo.project.name === "iphone") {
    const offer = page.getByRole("complementary", { name: "Install KeyCrypt" });
    await expect(offer).toContainText("Add to Home Screen");
    await offer.getByRole("button", { name: "Not now" }).click();
    await expect(offer).toHaveCount(0);
  }

  // Add a login.
  await page.getByRole("button", { name: "New item" }).click();
  await page.getByRole("menuitem", { name: "Login" }).click();
  const form = page.getByRole("dialog");
  await form.locator("#item-name").fill("Phone bank");
  await form.locator("#item-username").fill("pocket@example.test");
  await form.locator("#item-password").fill("Thumb-Typed-Pass-9!");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toBeHidden();
  await expectNoSidewaysScroll(page);

  // Copy without hovering: the row's copy button is visible and big enough.
  const row = page.getByTitle("View item").filter({ hasText: "Phone bank" });
  const copy = page.getByRole("button", { name: "Copy Password" });
  await expect(copy).toBeVisible();
  await expectTouchTarget(page, copy);
  await copy.click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Thumb-Typed-Pass-9!");

  // Details fill the screen.
  await row.click();
  const details = page.getByRole("dialog");
  await expect(details.getByRole("heading", { name: "Phone bank" })).toBeVisible();
  // The toast from copying mustn't widen the page either (sonner on phones).
  await expectNoSidewaysScroll(page);
  // Layout size, not the bounding box: the panel opens with a short zoom animation.
  const size = await details.evaluate((el: HTMLElement) => ({
    width: el.offsetWidth,
    height: el.offsetHeight,
  }));
  expect(size.width).toBe(viewport.width);
  expect(size.height).toBeGreaterThanOrEqual(viewport.height - 1);
  await expectTouchTarget(page, details.getByTitle("Reveal"));
  await page.keyboard.press("Escape");
  await expect(details).toBeHidden();

  // Move around with the tabs (in-app: a reload would lock the vault).
  for (const [name, url] of [
    ["Settings", /\/vault\/settings$/],
    ["Families", /\/vault\/families$/],
    ["Vault", /\/vault$/],
  ] as const) {
    await tabs.getByRole("link", { name }).click();
    await expect(page).toHaveURL(url);
    await expectNoSidewaysScroll(page);
  }

  // Lock and unlock.
  await page.getByRole("button", { name: "Lock vault" }).click();
  await expect(page).toHaveURL(/\/vault\/unlock$/);
  await expectNoSidewaysScroll(page);
  await page.locator("#masterPassword").fill(MASTER);
  await page.getByRole("button", { name: "Unlock vault" }).click();
  await expect(page).toHaveURL(/\/vault$/);
  await expect(page.getByText("Phone bank")).toBeVisible();
});
