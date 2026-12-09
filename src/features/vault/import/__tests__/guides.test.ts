import { existsSync, readFileSync } from "fs";
import { resolve } from "path";
import { describe, expect, it } from "vitest";
import { REPO_URL } from "@/lib/project-links";
import { IMPORT_FORMATS, IMPORT_GUIDES } from "..";

// The import dialog links each app's migration guide in docs/migrate.

const ROOT = resolve(__dirname, "../../../../..");
const PREFIX = `${REPO_URL}/blob/main/`;

describe("IMPORT_GUIDES", () => {
  it("has one guide per app KeyCrypt imports from", () => {
    expect(IMPORT_GUIDES.map((g) => g.app)).toEqual([
      "Bitwarden",
      "1Password",
      "LastPass",
      "KeePass",
      "Chrome or Edge",
    ]);
  });

  it.each(IMPORT_GUIDES.map((g) => [g.app, g.href]))("%s links a guide that exists", (_, href) => {
    expect(href.startsWith(PREFIX)).toBe(true);
    const path = resolve(ROOT, href.slice(PREFIX.length));
    expect(path.startsWith(resolve(ROOT, "docs/migrate"))).toBe(true);
    expect(existsSync(path)).toBe(true);
  });

  it("every guide covers exporting, importing, what's dropped and deleting the export", () => {
    for (const { href } of IMPORT_GUIDES) {
      const text = readFileSync(resolve(ROOT, href.slice(PREFIX.length)), "utf8");
      expect(text).toMatch(/^## 1\. /m);
      expect(text).toMatch(/^## 2\. Import into KeyCrypt$/m);
      expect(text).toMatch(/^## What comes across$/m);
      expect(text).toMatch(/^## What's left out$/m);
      expect(text).toMatch(/^## 3\. Check, then delete/m);
      expect(text).toContain("Settings → Import");
    }
  });

  it("names formats the dialog actually offers", () => {
    const labels = IMPORT_FORMATS.map((f) => f.label);
    for (const { href } of IMPORT_GUIDES) {
      const text = readFileSync(resolve(ROOT, href.slice(PREFIX.length)), "utf8");
      // Quoted labels such as "Bitwarden (.csv)", with line wrapping undone.
      const quoted = [...text.replace(/\s+/g, " ").matchAll(/"([^"]+ \(\.[a-z]+[^"]*\))"/g)];
      expect(quoted.length).toBeGreaterThan(0);
      for (const [, label] of quoted) expect(labels).toContain(label);
    }
  });
});
