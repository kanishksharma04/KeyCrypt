import { ManifestError, itemHash, openManifest, type VaultManifest } from "keycrypt/crypto";

// The extension's vault manifest check (docs/adr/0003-vault-integrity.md):
// the same check the web app's vault page makes (src/features/vault/vault-manifest.ts,
// compareWithManifest with scope "active"), limited to what the extension loads:
// logins and authenticator keys that aren't in Trash. Folder and favourite
// aren't served to the extension, so they aren't compared here; the web app
// checks them. The crypto (open the manifest, hash a row) is keycrypt/crypto's.
//
// Pure apart from the crypto; the background worker (src/vault.ts) fetches the
// rows and the stored manifest and remembers the highest counter it has seen,
// in memory only (extension storage holds nothing but the server address).

/** The item types the extension loads (GET /api/ext/items?type=…). */
export const CHECKED_TYPES: readonly string[] = ["LOGIN", "OTP_SECRET"];

export interface ServedRow {
  id: string;
  type: string;
  ciphertext: string;
  iv: string;
}

export interface StoredManifest {
  ciphertext: string;
  iv: string;
  counter: number;
}

export type IntegrityProblem =
  | { kind: "missing-item" | "unexpected-item"; id: string }
  | { kind: "changed-item"; id: string; fields: Array<"content" | "type" | "trash"> };

export type IntegrityResult =
  /** Everything served matches the manifest. */
  | { status: "ok"; counter: number }
  /** The vault has no manifest yet and none was seen: nothing to check (the web app creates the first). */
  | { status: "unchecked" }
  /** The server serves an older manifest than this extension has already seen. */
  | { status: "rolled-back"; served: number; seen: number }
  /** No manifest, although this extension has seen one. */
  | { status: "missing" }
  /** The stored manifest doesn't open with the vault key (changed or replaced). */
  | { status: "invalid" }
  /** Items served don't match the manifest. */
  | { status: "mismatch"; counter: number; problems: IntegrityProblem[] };

/** Compare the served rows (logins and authenticators not in Trash) with the manifest. */
export async function compareServedRows(
  manifest: VaultManifest,
  rows: ServedRow[],
  types: readonly string[] = CHECKED_TYPES
): Promise<IntegrityProblem[]> {
  const problems: IntegrityProblem[] = [];
  const byId = new Map(manifest.items.map((e) => [e.id, e]));
  const served = new Map(rows.map((row) => [row.id, row]));

  for (const entry of manifest.items) {
    if (entry.deletedAt !== null || !types.includes(entry.type)) continue;
    const row = served.get(entry.id);
    if (!row) {
      problems.push({ kind: "missing-item", id: entry.id });
      continue;
    }
    const fields: Array<"content" | "type"> = [];
    if ((await itemHash(row)) !== entry.hash) fields.push("content");
    if (row.type !== entry.type) fields.push("type");
    if (fields.length) problems.push({ kind: "changed-item", id: entry.id, fields });
  }
  for (const row of rows) {
    const entry = byId.get(row.id);
    if (!entry) problems.push({ kind: "unexpected-item", id: row.id });
    else if (entry.deletedAt !== null) {
      problems.push({ kind: "changed-item", id: row.id, fields: ["trash"] });
    }
  }
  return problems;
}

/**
 * Check what the server served against its stored manifest. `seen` is the
 * highest counter this extension has opened for the user (0 if none).
 */
export async function checkIntegrity(
  key: CryptoKey,
  userId: string,
  stored: StoredManifest | null,
  rows: ServedRow[],
  seen: number
): Promise<IntegrityResult> {
  if (!stored) return seen > 0 ? { status: "missing" } : { status: "unchecked" };
  if (stored.counter < seen) return { status: "rolled-back", served: stored.counter, seen };
  let manifest: VaultManifest;
  try {
    manifest = await openManifest(key, stored, userId);
  } catch (err) {
    if (err instanceof ManifestError) return { status: "invalid" };
    throw err;
  }
  const problems = await compareServedRows(manifest, rows);
  return problems.length
    ? { status: "mismatch", counter: manifest.counter, problems }
    : { status: "ok", counter: manifest.counter };
}

/** Whether the popup should warn. */
export function needsWarning(result: IntegrityResult): boolean {
  return result.status !== "ok" && result.status !== "unchecked";
}

/** One sentence for the popup's warning, without item ids or contents. */
export function describeIntegrity(result: IntegrityResult): string {
  switch (result.status) {
    case "rolled-back":
      return "The server sent an older copy of your vault than this extension has already seen.";
    case "missing":
      return "The server no longer sends your vault's integrity record.";
    case "invalid":
      return "Your vault's integrity record doesn't open with your vault key.";
    case "mismatch": {
      const n = result.problems.length;
      return `${n} ${n === 1 ? "item doesn't" : "items don't"} match what was last saved in KeyCrypt.`;
    }
    default:
      return "";
  }
}
