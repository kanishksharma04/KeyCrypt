import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { saveRecoveryKit } from "./recovery-kit";

// Automated accessibility checks (axe-core, WCAG 2.1 A and AA) on the main
// pages, in the light and the dark theme. Serious and critical violations fail
// the test. Minor and moderate ones fail too, unless listed in ACCEPTED below
// with the reason they are left.

/**
 * Rules left on purpose, by axe rule id, with the reason. Keep this short:
 * every entry is a known gap, not a preference.
 */
const ACCEPTED: Record<string, string> = {};

const THEMES = ["light", "dark"] as const;
const run = Date.now();
const ACCOUNT_PASSWORD = "Account-Pass-123!";
const MASTER = "A11y-Master-Pass-1!";

type Finding = { page: string; id: string; impact: string; help: string; targets: string[] };

async function scan(page: Page, name: string, findings: Finding[]) {
  // Let entry animations settle so colours are measured at rest.
  await page.waitForTimeout(400);
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  for (const v of result.violations) {
    findings.push({
      page: name,
      id: v.id,
      impact: v.impact ?? "unknown",
      help: v.help,
      targets: v.nodes.slice(0, 4).map((n) => {
        const data = n.any[0]?.data as
          | {
              fgColor?: string;
              bgColor?: string;
              contrastRatio?: number;
              expectedContrastRatio?: string;
            }
          | undefined;
        const contrast =
          data?.contrastRatio !== undefined
            ? ` [${data.fgColor} on ${data.bgColor}: ${data.contrastRatio}, needs ${data.expectedContrastRatio}]`
            : "";
        return `${n.html.replace(/\s+/g, " ").slice(0, 140)}${contrast}`;
      }),
    });
  }
}

for (const theme of THEMES) {
  test(`key pages have no accessibility violations (${theme} theme)`, async ({ page }) => {
    test.setTimeout(240_000);
    // next-themes reads its choice from localStorage before the first paint.
    await page.addInitScript((t) => window.localStorage.setItem("theme", t), theme);
    const findings: Finding[] = [];
    const email = `e2e-a11y-${theme}-${run}@test.local`;

    // Signed out.
    await page.goto("/");
    await scan(page, "landing", findings);
    await page.goto("/auth/signin");
    await scan(page, "sign-in", findings);
    await page.goto("/auth/signup");
    await scan(page, "sign-up", findings);

    // Sign up, then the vault setup page.
    await page.locator("#name").fill("A11y User");
    await page.locator("#email").fill(email);
    await page.locator("#password").fill(ACCOUNT_PASSWORD);
    await page.locator("#confirmPassword").fill(ACCOUNT_PASSWORD);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page).toHaveURL(/\/auth\/signin$/);
    await page.locator("#email").fill(email);
    await page.locator("#password").fill(ACCOUNT_PASSWORD);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(/\/vault\/setup$/);
    await scan(page, "vault setup", findings);
    await page.locator("#masterPassword").fill(MASTER);
    await page.locator("#confirmPassword").fill(MASTER);
    await page.getByRole("button", { name: "Create vault" }).click();
    const confirm = page.getByRole("dialog");
    await confirm.locator("#confirm-account-password").fill(ACCOUNT_PASSWORD);
    await confirm.getByRole("button", { name: "Create vault" }).click();
    await saveRecoveryKit(page);

    // The vault with items, an item's details panel, Settings, Trash, Shared.
    for (const name of ["Mail account", "Old router"]) {
      await page.getByRole("button", { name: "New item" }).click();
      await page.getByRole("menuitem", { name: "Login" }).click();
      const d = page.getByRole("dialog");
      await d.locator("#item-name").fill(name);
      await d.locator("#item-username").fill("someone@example.com");
      await d.locator("#item-password").fill("Correct-Horse-Staple-9!");
      await d.locator("#item-url").fill("https://example.com");
      await d.getByRole("button", { name: "Save" }).click();
      await expect(d).toBeHidden();
    }
    await expect(page.getByText("2 items")).toBeVisible();
    await scan(page, "vault list", findings);

    await page.getByTitle("View item").filter({ hasText: "Mail account" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await scan(page, "item details", findings);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();

    // Move one item to the Trash so the Trash page has a row.
    await page.getByTitle("View item").filter({ hasText: "Old router" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Move to Trash" }).click();
    const confirmTrash = page.getByRole("dialog", { name: "Move to Trash?" });
    await confirmTrash.getByRole("button", { name: "Move to Trash" }).click();
    await expect(page.getByTitle("View item").filter({ hasText: "Old router" })).toHaveCount(0);

    await page.getByRole("link", { name: "Settings" }).click();
    await expect(page).toHaveURL(/\/vault\/settings$/);
    await scan(page, "settings", findings);

    // In-app links: a full page load would lock the vault.
    await page.getByRole("link", { name: "Trash" }).click();
    await expect(page).toHaveURL(/\/vault\/trash$/);
    await expect(page.getByText("Old router")).toBeVisible();
    await scan(page, "trash", findings);

    await page.getByRole("link", { name: "Shared" }).click();
    await expect(page).toHaveURL(/\/vault\/shared$/);
    await scan(page, "shared with me", findings);

    // A reload locks the vault: the unlock page.
    await page.goto("/vault");
    await expect(page).toHaveURL(/\/vault\/unlock$/);
    await scan(page, "unlock", findings);

    // The offline page (online here, so it shows its unlock form or notice).
    await page.goto("/offline");
    await scan(page, "offline", findings);

    const failing = findings.filter((f) => !(f.id in ACCEPTED));
    if (findings.length > 0) {
      console.log(
        `axe (${theme}):\n` +
          findings
            .map(
              (f) =>
                `  [${f.impact}] ${f.page}: ${f.id} (${f.help})${f.id in ACCEPTED ? " [accepted]" : ""}\n      ${f.targets.join("\n      ")}`
            )
            .join("\n")
      );
    }
    expect(failing, "accessibility violations (see the log above)").toEqual([]);
  });
}
