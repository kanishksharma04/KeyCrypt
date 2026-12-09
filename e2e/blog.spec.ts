import { expect, test } from "@playwright/test";

// The blog (/blog) renders docs/blog/*.md, compiled into the build, signed out,
// under the same CSP as every other page.

const POSTS = [
  {
    slug: "how-keycrypt-encrypts-your-vault",
    title: "How KeyCrypt encrypts your vault",
    heading: "From master password to vault key",
  },
  {
    slug: "how-to-check-a-keycrypt-deployment",
    title: "How to check that a KeyCrypt deployment runs the published build",
    heading: "4. Compare every file",
  },
] as const;

test("the blog is linked from the landing page and renders both posts", async ({ page }) => {
  const csp: string[] = [];
  page.on("console", (message) => {
    if (/Content Security Policy/i.test(message.text())) csp.push(message.text());
  });

  await page.goto("/");
  await page.getByRole("contentinfo").getByRole("link", { name: "Blog", exact: true }).click();
  await expect(page).toHaveURL(/\/blog$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Notes on how KeyCrypt works" })
  ).toBeVisible();

  for (const post of POSTS) {
    await page.goto("/blog");
    await page.getByRole("link", { name: post.title }).click();
    await expect(page).toHaveURL(new RegExp(`/blog/${post.slug}$`));
    await expect(page.getByRole("heading", { level: 1, name: post.title })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: post.heading })).toBeVisible();
  }

  // Code blocks render as text, and repository links point at GitHub.
  await expect(
    page.locator("pre").filter({ hasText: "node scripts/verify-deployment.mjs" }).first()
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "SECURITY.md" })).toHaveAttribute(
    "href",
    "https://github.com/kanishksharma04/KeyCrypt/blob/main/SECURITY.md"
  );

  expect(csp, "no CSP violations").toEqual([]);
});

test("blog pages send the same nonce-based CSP, and unknown posts are 404", async ({ request }) => {
  const home = (await request.get("/")).headers()["content-security-policy"] ?? "";
  const post = await request.get(`/blog/${POSTS[0].slug}`);
  expect(post.status()).toBe(200);
  const csp = post.headers()["content-security-policy"] ?? "";
  expect(csp).toContain("'nonce-");
  // Identical apart from the per-request nonce.
  const withoutNonce = (value: string) => value.replace(/'nonce-[^']+'/g, "'nonce'");
  expect(withoutNonce(csp)).toBe(withoutNonce(home));

  expect((await request.get("/blog/no-such-post")).status()).toBe(404);
});
