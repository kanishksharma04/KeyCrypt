import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// .vercelignore keeps local-only files out of any `vercel` CLI upload.
const patterns = readFileSync(join(__dirname, "..", "..", ".vercelignore"), "utf8")
  .split("\n")
  .map((line) => line.trim())
  .filter((line) => line && !line.startsWith("#"));

describe(".vercelignore", () => {
  it("keeps local secrets and local-only files out of uploads", () => {
    for (const pattern of [".env*", "*.pem", "*.pdf", "AGENTS.md", ".claude"]) {
      expect(patterns).toContain(pattern);
    }
  });

  it("never re-includes an env file", () => {
    expect(patterns.filter((p) => p.startsWith("!") && p.includes(".env"))).toEqual([]);
  });

  it("doesn't exclude what the build needs", () => {
    for (const needed of [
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
