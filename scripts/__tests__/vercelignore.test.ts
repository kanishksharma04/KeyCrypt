import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

// .vercelignore keeps local-only files out of any `vercel` CLI upload, including
// `vercel deploy --prebuilt` in release.yml, which also follows it.
const rules = readFileSync(join(__dirname, "..", "..", ".vercelignore"), "utf8");
const patterns = rules
  .split("\n")
  .map((line) => line.trim())
  .filter((line) => line && !line.startsWith("#"));

// The rules as git applies them (gitignore syntax, like the Vercel CLI), in a
// scratch repository so the project's own .gitignore plays no part.
const repo = mkdtempSync(join(tmpdir(), "vercelignore-"));
spawnSync("git", ["init", "-q"], { cwd: repo });
mkdirSync(join(repo, ".git", "info"), { recursive: true });
writeFileSync(join(repo, ".git", "info", "exclude"), rules);
afterAll(() => rmSync(repo, { recursive: true, force: true }));

function ignored(paths: string[]): string[] {
  const result = spawnSync("git", ["check-ignore", "--no-index", "--stdin"], {
    cwd: repo,
    input: paths.join("\n") + "\n",
    encoding: "utf8",
  });
  // Exit 1 means none of them is ignored.
  expect([0, 1]).toContain(result.status);
  return result.stdout.split("\n").filter(Boolean);
}

describe(".vercelignore", () => {
  it("never drops what a prebuilt deploy reads (v0.4.3 failed without .next)", () => {
    expect(
      ignored([
        ".next/server/chunks/[turbopack]_runtime.js",
        // Referenced by the prebuilt functions; v0.4.4's deploy failed without it.
        ".env.example",
        ".next/build-manifest.json",
        ".next/server/app/vault/page/build-manifest.json",
        ".next/server/app/page.js.nft.json",
        ".next/required-server-files.json",
        ".vercel/output/config.json",
        ".vercel/output/functions/index.func/.vc-config.json",
        "node_modules/next/dist/server/next-server.js",
        "node_modules/.prisma/client/libquery_engine-rhel-openssl-3.0.x.so.node",
        "node_modules/some-package/coverage/index.js",
        "node_modules/some-package/build-manifest.json",
        "node_modules/some-package/debug.log",
      ])
    ).toEqual([]);
  });

  it("drops secrets, local files and root build artefacts", () => {
    const paths = [
      ".env",
      ".env.local",
      ".env.bak",
      ".env.production.local",
      ".vercel/.env.production.local",
      "src/.env.example",
      "config/server.pem",
      "deploy/signing.key",
      "KeyCrypt-Analysis.pdf",
      "AGENTS.md",
      ".claude/settings.local.json",
      ".next/cache/images/a.webp",
      "coverage/index.html",
      "build-manifest.sha256.json",
      "build-manifest.sha256.json.sigstore.json",
      "extension/dist/manifest.json",
      "pnpm-debug.log",
    ];
    expect(ignored(paths)).toEqual(paths);
  });

  it("keeps local secrets and local-only files out of uploads", () => {
    for (const pattern of [".env*", "*.pem", "*.pdf", "AGENTS.md", ".claude"]) {
      expect(patterns).toContain(pattern);
    }
  });

  it("re-includes only the tracked .env.example, never a real env file", () => {
    expect(patterns.filter((p) => p.startsWith("!"))).toEqual(["!/.env.example"]);
  });

  it("doesn't exclude what the build needs", () => {
    for (const needed of [
      ".next",
      ".vercel",
      "node_modules",
      "src",
      "public",
      "prisma",
      "package.json",
      "pnpm-lock.yaml",
      "next.config.ts",
    ]) {
      expect(patterns).not.toContain(needed);
    }
  });
});
