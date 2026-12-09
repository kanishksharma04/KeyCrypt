import { readFileSync } from "fs";
import { resolve } from "path";
import { describe, expect, it } from "vitest";
import { AUDIT_RETENTION_DEFAULT_DAYS } from "@/lib/audit-retention";
import { CLIPBOARD_CLEAR_MS } from "@/lib/clipboard";
import { HIDDEN_LOCK_MS, INACTIVITY_MS } from "@/lib/vault-lock";
import { REAUTH_TTL_MS } from "@/lib/reauth";
import { SESSION_MAX_AGE_S } from "@/lib/auth.config";
import { TOKEN_VERSION_CHECK_INTERVAL_MS } from "@/lib/session-version";
import {
  DEFAULT_ARGON2ID_PARAMS,
  folderAad,
  itemAad,
  manifestAad,
  PBKDF2_ITERATIONS,
  RECOVERY_KEY_BYTES,
  SALT_LENGTH,
} from "@/lib/crypto";

// docs/threat-model.md states concrete parameters; keep them in step with the code.

const doc = readFileSync(resolve(__dirname, "../../../docs/threat-model.md"), "utf8");
const securityTxt = readFileSync(
  resolve(__dirname, "../../../public/.well-known/security.txt"),
  "utf8"
);

const fmt = (n: number) => n.toLocaleString("en");

describe("docs/threat-model.md matches the code", () => {
  it.each([
    ["Argon2id memory", `${DEFAULT_ARGON2ID_PARAMS.memoryKiB / 1024} MiB memory`],
    [
      "Argon2id iterations",
      `${DEFAULT_ARGON2ID_PARAMS.iterations} iterations, parallelism ${DEFAULT_ARGON2ID_PARAMS.parallelism}`,
    ],
    ["salt length", `${SALT_LENGTH}-byte salt`],
    ["PBKDF2 iterations", `${fmt(PBKDF2_ITERATIONS)} iterations`],
    ["recovery key size", `${RECOVERY_KEY_BYTES * 8} random bits`],
    [
      "audit retention",
      `kept for **${AUDIT_RETENTION_DEFAULT_DAYS} days** by default (\`AUDIT_RETENTION_DAYS\``,
    ],
    ["clipboard clear", `${CLIPBOARD_CLEAR_MS / 1000} seconds after a copy`],
    ["idle lock", `${INACTIVITY_MS / 60_000} minutes of inactivity`],
    ["hidden-tab lock", `${HIDDEN_LOCK_MS / 60_000} minutes in a hidden tab`],
    ["re-auth window", `within the last ${REAUTH_TTL_MS / 60_000} minutes`],
    ["session age", `${SESSION_MAX_AGE_S / 86_400}-day maximum`],
    ["revocation delay", `within ${TOKEN_VERSION_CHECK_INTERVAL_MS / 1000} seconds`],
  ])("%s", (_label, text) => {
    expect(doc).toContain(text);
  });

  it("describes the AAD formats the code uses", () => {
    expect(itemAad({ userId: "U", itemId: "I", type: "T" })).toBe("kc:v2|U|I|T");
    expect(doc).toContain("`kc:v2|<userId>|<itemId>|<type>`");
    expect(folderAad({ userId: "U", folderId: "F" })).toBe("kc:v2-folder|U|F");
    expect(doc).toContain("`kc:v2-folder|<userId>|<folderId>`");
  });

  it("describes the vault manifest, and what it leaves uncovered", () => {
    // The manifest pins each item's exact ciphertext (ADR 0003); the item AAD stays v2.
    expect(itemAad({ userId: "U", itemId: "I", type: "T" }).split("|")).toHaveLength(4);
    expect(manifestAad("U", 3)).toBe("kc:v2-manifest|U|3");
    expect(doc).toContain("### Vault integrity (manifest)");
    expect(doc).toContain("`kc:v2-manifest|<userId>|<counter>`");
    const notCovered = doc.slice(
      doc.indexOf("## Attacks not covered"),
      doc.indexOf("\n## ", doc.indexOf("## Attacks not covered") + 1)
    );
    expect(notCovered).toContain(
      "**Rollback, withholding and metadata changes, outside what the vault manifest covers.**"
    );
    expect(notCovered).toContain("trust on first use");
    expect(doc).not.toContain("**Vault integrity against a malicious server.** The planned fix");
    expect(doc).toMatch(/\| Swapping or replaying ciphertext between rows +\| Between rows only:/);
  });
});

describe("public/.well-known/security.txt (RFC 9116)", () => {
  const field = (name: string) => securityTxt.match(new RegExp(`^${name}: (.+)$`, "m"))?.[1];

  // When this file was last published; Expires must stay under a year after it.
  const PUBLISHED = new Date("2026-11-15T00:00:00.000Z");
  const KNOWN_FIELDS = new Set([
    "Acknowledgments",
    "Canonical",
    "Contact",
    "Encryption",
    "Expires",
    "Hiring",
    "Policy",
    "Preferred-Languages",
    "CSAF",
  ]);

  it("has a Contact, Acknowledgments and a Policy", () => {
    expect(field("Contact")).toBe(
      "https://github.com/kanishksharma04/KeyCrypt/security/advisories/new"
    );
    expect(field("Policy")).toMatch(/\/SECURITY\.md$/);
    expect(field("Acknowledgments")).toMatch(/^https:\/\/.+\/docs\/security-acknowledgments\.md$/);
  });

  it("is valid under RFC 9116: known fields, one Expires under a year ahead, https URIs", () => {
    const lines = securityTxt.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith("#"));
    const fields = lines.map((line) => {
      const match = /^([A-Za-z-]+): (\S.*)$/.exec(line);
      expect(match, `"${line}" is "Field: value"`).not.toBeNull();
      return { name: match![1]!, value: match![2]! };
    });
    for (const { name } of fields) expect(KNOWN_FIELDS.has(name), name).toBe(true);

    // Contact is required (at least once); Expires exactly once (§2.5.3, §2.5.5).
    expect(fields.filter((f) => f.name === "Contact").length).toBeGreaterThanOrEqual(1);
    const expires = fields.filter((f) => f.name === "Expires");
    expect(expires).toHaveLength(1);
    const date = new Date(expires[0]!.value);
    expect(Number.isNaN(date.getTime())).toBe(false);
    expect(expires[0]!.value).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/);
    expect(date.getTime()).toBeGreaterThan(PUBLISHED.getTime());
    // "less than a year into the future" (§2.5.5)
    expect(date.getTime() - PUBLISHED.getTime()).toBeLessThan(365 * 24 * 60 * 60 * 1000);

    // Web URIs must be https (§2.5.3, §2.5.1 and friends).
    for (const { name, value } of fields) {
      if (["Contact", "Acknowledgments", "Policy", "Canonical", "Hiring"].includes(name)) {
        expect(value, name).toMatch(/^(https:\/\/|mailto:|tel:)/);
      }
    }
    expect(field("Preferred-Languages")).toBe("en");
  });
});
