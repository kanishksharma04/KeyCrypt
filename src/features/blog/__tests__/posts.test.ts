import { describe, expect, it } from "vitest";
import { formatPostDate, getPost, listPosts, parseFrontMatter, postFromFile } from "../posts";
import { parseBlocks } from "../markdown";

describe("the published posts", () => {
  it("are both docs/blog posts, newest first, with their metadata", () => {
    const posts = listPosts();
    expect(posts.map((p) => p.slug).sort()).toEqual([
      "how-keycrypt-encrypts-your-vault",
      "how-to-check-a-keycrypt-deployment",
    ]);
    for (const post of posts) {
      expect(post.title).toBeTruthy();
      expect(post.summary.length).toBeGreaterThan(20);
      expect(post.body.startsWith("# ")).toBe(false);
    }
    const dates = posts.map((p) => p.date);
    expect([...dates].sort().reverse()).toEqual(dates);
  });

  it("include the deployment-check post with its real commands", () => {
    const post = getPost("how-to-check-a-keycrypt-deployment");
    expect(post?.title).toBe("How to check that a KeyCrypt deployment runs the published build");
    expect(post?.body).toContain(
      "node scripts/verify-deployment.mjs https://keycrypt-woad.vercel.app"
    );
    expect(post?.body).toContain("cosign verify-blob build-manifest.sha256.json");
    expect(post?.body).toContain("MATCH: all 97 files match build");
  });

  it("use only Markdown the renderer supports", () => {
    for (const post of listPosts()) {
      // No tables, images, raw HTML or deeper headings: they would show as plain text.
      expect(post.body).not.toMatch(/^\|/m);
      expect(post.body).not.toMatch(/!\[/);
      expect(post.body).not.toMatch(/^<\w/m);
      expect(post.body).not.toMatch(/^#{4,}\s/m);
      expect(parseBlocks(post.body).length).toBeGreaterThan(5);
    }
  });

  it("returns nothing for an unknown slug", () => {
    expect(getPost("no-such-post")).toBeUndefined();
  });
});

describe("postFromFile", () => {
  const file = (meta: string) => `---\n${meta}\n---\n\n# Title\n\nBody.\n`;

  it("skips drafts and reads published posts", () => {
    expect(postFromFile("/docs/blog/a.md", file("title: A\nstatus: draft"))).toBeNull();
    expect(
      postFromFile(
        "/docs/blog/a-post.md",
        file("title: A\ndate: 2026-12-09\nsummary: S\nstatus: published")
      )
    ).toEqual({ slug: "a-post", title: "A", date: "2026-12-09", summary: "S", body: "Body." });
  });

  it("refuses a published post without its metadata or with an unsafe file name", () => {
    expect(() => postFromFile("/docs/blog/a.md", file("title: A\nstatus: published"))).toThrow();
    expect(() =>
      postFromFile(
        "/docs/blog/A_B.md",
        file("title: A\ndate: 2026-12-09\nsummary: S\nstatus: published")
      )
    ).toThrow();
  });

  it("parses front matter with colons in values", () => {
    expect(parseFrontMatter("---\nsummary: a: b\n---\nx").meta.summary).toBe("a: b");
  });
});

describe("formatPostDate", () => {
  it("writes the date in UTC", () => {
    expect(formatPostDate("2026-12-09")).toBe("9 December 2026");
  });
});
