import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import {
  countCodeLines,
  CRYPTO_BUDGET,
  DATA_FILES,
  measureCryptoCore,
} from "../lib/crypto-budget.mjs";

const root = resolve(__dirname, "../..");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

describe("countCodeLines", () => {
  it("counts code, not blank lines or comments", () => {
    const text = [
      "// a line comment",
      "",
      "/**",
      " * a doc comment",
      " */",
      "export const a = 1; // trailing comment still counts",
      "/* one-line block */",
      "/* block */ const b = 2;",
      "const url = 'https://example.com';",
      "  /* starts",
      "     ends */ const c = 3;",
    ].join("\n");
    expect(countCodeLines(text)).toBe(4);
  });
});

const temps: string[] = [];
function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), "kc-budget-"));
  temps.push(d);
  return d;
}
afterEach(() => {
  for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("measureCryptoCore", () => {
  it("skips tests, __tests__ folders and data files", () => {
    const dir = tempDir();
    mkdirSync(join(dir, "__tests__"));
    mkdirSync(join(dir, "sub"));
    writeFileSync(join(dir, "a.ts"), "const a = 1;\nconst b = 2;\n");
    writeFileSync(join(dir, "sub", "c.ts"), "export {};\n");
    writeFileSync(join(dir, "a.test.ts"), "x();\n");
    writeFileSync(join(dir, "__tests__", "b.ts"), "x();\n");
    writeFileSync(join(dir, "notes.md"), "not code\n");
    for (const data of Object.keys(DATA_FILES)) writeFileSync(join(dir, data), "x();\n");
    expect(measureCryptoCore(dir)).toEqual({
      files: [
        { file: "a.ts", lines: 2 },
        { file: "sub/c.ts", lines: 1 },
      ],
      total: 3,
    });
  });
});

describe("the crypto core's budget", () => {
  it("is not exceeded", () => {
    const { total } = measureCryptoCore(resolve(root, "src/lib/crypto"));
    expect(total).toBeLessThanOrEqual(CRYPTO_BUDGET);
  });

  it("is the number the review pack states", () => {
    const formatted = CRYPTO_BUDGET.toLocaleString("en-US");
    expect(read("docs/security-review.md")).toContain(`**Budget: ${formatted} code lines**`);
  });

  it("is checked in CI and named in the pull request template", () => {
    expect(read("package.json")).toContain(
      '"check:budget": "node scripts/check-crypto-budget.mjs"'
    );
    expect(read(".github/workflows/ci.yml")).toContain("run: pnpm check:budget");
    expect(read(".github/PULL_REQUEST_TEMPLATE.md")).toContain(
      "This change widens what an auditor must review, and an ADR is included"
    );
  });

  it("makes the check fail when the core is over budget", () => {
    const ok = spawnSync(process.execPath, [resolve(root, "scripts/check-crypto-budget.mjs")]);
    expect(ok.status).toBe(0);

    // Run the same check against a copy of the module with a budget of 1 line.
    const dir = tempDir();
    mkdirSync(join(dir, "scripts/lib"), { recursive: true });
    mkdirSync(join(dir, "src/lib/crypto"), { recursive: true });
    writeFileSync(
      join(dir, "scripts/lib/crypto-budget.mjs"),
      read("scripts/lib/crypto-budget.mjs").replace(
        /export const CRYPTO_BUDGET = \d+;/,
        "export const CRYPTO_BUDGET = 1;"
      )
    );
    writeFileSync(
      join(dir, "scripts/check-crypto-budget.mjs"),
      read("scripts/check-crypto-budget.mjs")
    );
    writeFileSync(join(dir, "src/lib/crypto/a.ts"), "const a = 1;\nconst b = 2;\n");
    const over = spawnSync(process.execPath, [join(dir, "scripts/check-crypto-budget.mjs")], {
      encoding: "utf8",
    });
    expect(over.status).toBe(1);
    expect(over.stdout).toContain("2 code lines in 1 files; budget 1 (1 over)");
    expect(over.stderr).toContain("over its size budget");
  });
});
