// Size budget for the crypto core (src/lib/crypto): the code an auditor must
// read line by line. `pnpm check:budget` and CI fail when it grows past
// CRYPTO_BUDGET. Raising the budget is a deliberate decision: it needs an ADR
// (docs/adr) and the new number in docs/security-review.md.

import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * Maximum code lines in src/lib/crypto. Measured 2026-11-24 at 1,550 lines, so
 * the first budget was 1,785 (about 15% more); raised to 1,950 by
 * docs/adr/0003-vault-integrity.md (the vault manifest) and to 2,100 by
 * docs/adr/0004-encrypted-imports.md (Bitwarden and KeePass imports). Keep in sync with
 * docs/security-review.md (a unit test checks).
 *
 * FROZEN at 2,100 until the independent audit report: no new cryptographic
 * features or primitives, only bug and security fixes (docs/adr/0002-product-direction.md,
 * "Addendum (2026-12-07): crypto feature freeze until the audit").
 */
export const CRYPTO_BUDGET = 2100;

/** Files that are data, not code, with the reason. Their contents are checked by tests. */
export const DATA_FILES = {
  "eff-large-wordlist.ts":
    "the EFF large wordlist, checked against the published list in passphrase.test.ts",
};

const SOURCE = /\.(ts|tsx|mts|js|mjs)$/;
const TEST = /\.test\.[cm]?[jt]sx?$/;

/**
 * Counts code lines: non-blank lines that aren't only a comment. A line with
 * code and a trailing comment counts. Block comments may span lines.
 */
export function countCodeLines(text) {
  let count = 0;
  let inBlock = false;
  for (const raw of text.split("\n")) {
    let line = raw.trim();
    let code = false;
    while (line.length > 0) {
      if (inBlock) {
        const end = line.indexOf("*/");
        if (end === -1) {
          line = "";
          break;
        }
        inBlock = false;
        line = line.slice(end + 2).trim();
      } else if (line.startsWith("//")) {
        break;
      } else if (line.startsWith("/*")) {
        inBlock = true;
        line = line.slice(2);
      } else {
        code = true;
        break;
      }
    }
    if (code) count++;
  }
  return count;
}

/** Every counted file under `dir` (tests, __tests__ and DATA_FILES excluded), with its lines. */
export function measureCryptoCore(dir) {
  const files = [];
  const walk = (d) => {
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      const path = join(d, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "__tests__") walk(path);
      } else if (SOURCE.test(entry.name) && !TEST.test(entry.name)) {
        const rel = relative(dir, path).split("\\").join("/");
        if (rel in DATA_FILES) continue;
        files.push({ file: rel, lines: countCodeLines(readFileSync(path, "utf8")) });
      }
    }
  };
  walk(dir);
  files.sort((a, b) => b.lines - a.lines || a.file.localeCompare(b.file));
  const total = files.reduce((sum, f) => sum + f.lines, 0);
  return { files, total };
}
