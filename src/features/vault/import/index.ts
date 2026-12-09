import { isBitwardenPasswordProtected, isKdbx } from "@/lib/crypto";
import { REPO_URL } from "@/lib/project-links";
import { parseBitwardenCsv, parseBitwardenEncryptedJson, parseBitwardenJson } from "./bitwarden";
import { parseKeePass } from "./keepass";
import { parseChromeCsv } from "./chrome";
import { isKeyCryptExport, parseKeyCryptExport } from "./keycrypt";
import { parseLastPassCsv } from "./lastpass";
import { parseOnePasswordCsv } from "./onepassword";
import { ImportFormatError, type ImportFormat, type ImportResult } from "./types";

export * from "./types";
export { folderKey, importFolderNames, sealImportBatches, IMPORT_BATCH_SIZE } from "./seal";

export const IMPORT_FORMATS: ReadonlyArray<{ id: ImportFormat; label: string }> = [
  { id: "bitwarden-json", label: "Bitwarden (.json, unencrypted)" },
  { id: "bitwarden-encrypted-json", label: "Bitwarden (.json, password protected)" },
  { id: "keepass-kdbx", label: "KeePass / KeePassXC (.kdbx)" },
  { id: "bitwarden-csv", label: "Bitwarden (.csv)" },
  { id: "1password-csv", label: "1Password (.csv)" },
  { id: "lastpass-csv", label: "LastPass (.csv)" },
  { id: "chrome-csv", label: "Chrome / Edge (.csv)" },
  { id: "keycrypt-export", label: "KeyCrypt encrypted export (.json)" },
];

/** The migration guides in docs/migrate, one per app KeyCrypt imports from. */
export const IMPORT_GUIDES: ReadonlyArray<{ app: string; href: string }> = [
  { app: "Bitwarden", href: `${REPO_URL}/blob/main/docs/migrate/bitwarden.md` },
  { app: "1Password", href: `${REPO_URL}/blob/main/docs/migrate/1password.md` },
  { app: "LastPass", href: `${REPO_URL}/blob/main/docs/migrate/lastpass.md` },
  { app: "KeePass", href: `${REPO_URL}/blob/main/docs/migrate/keepass.md` },
  { app: "Chrome or Edge", href: `${REPO_URL}/blob/main/docs/migrate/chrome.md` },
];

/** Guess the format from the file's content. Null if it isn't recognised. */
export function detectImportFormat(text: string): ImportFormat | null {
  const trimmed = text.replace(/^﻿/, "").trimStart();
  if (trimmed.startsWith("{")) {
    if (isKeyCryptExport(trimmed)) return "keycrypt-export";
    try {
      const data = JSON.parse(trimmed) as { items?: unknown };
      if (isBitwardenPasswordProtected(data)) return "bitwarden-encrypted-json";
      return Array.isArray(data?.items) ? "bitwarden-json" : null;
    } catch {
      return null;
    }
  }
  const header = (trimmed.split(/\r?\n/, 1)[0] ?? "")
    .toLowerCase()
    .split(",")
    .map((h) => h.trim().replace(/^"|"$/g, ""));
  const has = (h: string) => header.includes(h);
  if (has("login_password")) return "bitwarden-csv";
  if (has("extra") && has("grouping")) return "lastpass-csv";
  if (has("title") && has("password")) return "1password-csv";
  if (has("url") && has("username") && has("password")) return "chrome-csv";
  return null;
}

/** Binary formats (read as bytes, not text). */
export const BINARY_FORMATS: ReadonlySet<ImportFormat> = new Set(["keepass-kdbx"]);

/** Formats that need the file's password. */
export const PASSWORD_FORMATS: ReadonlySet<ImportFormat> = new Set([
  "keycrypt-export",
  "bitwarden-encrypted-json",
  "keepass-kdbx",
]);

/** A KeePass database, recognised by its first bytes. */
export function detectBinaryFormat(bytes: Uint8Array): ImportFormat | null {
  return isKdbx(bytes) ? "keepass-kdbx" : null;
}

/**
 * Parse an export file in the browser. `exportPassword` is the file's own
 * password, for the formats in PASSWORD_FORMATS. A binary format takes `bytes`.
 */
export async function parseImportFile(
  format: ImportFormat,
  text: string,
  exportPassword = "",
  bytes?: ArrayBuffer
): Promise<ImportResult> {
  if (PASSWORD_FORMATS.has(format) && !exportPassword) {
    throw new ImportFormatError("Enter the file's password.");
  }
  switch (format) {
    case "bitwarden-encrypted-json":
      return parseBitwardenEncryptedJson(text, exportPassword);
    case "keepass-kdbx":
      if (!bytes) throw new ImportFormatError("Choose the .kdbx file again.");
      return parseKeePass(bytes, exportPassword);
    case "bitwarden-json":
      return parseBitwardenJson(text);
    case "bitwarden-csv":
      return parseBitwardenCsv(text);
    case "1password-csv":
      return parseOnePasswordCsv(text);
    case "lastpass-csv":
      return parseLastPassCsv(text);
    case "chrome-csv":
      return parseChromeCsv(text);
    case "keycrypt-export":
      return parseKeyCryptExport(text, exportPassword);
  }
}

/** Items per type, for the preview. */
export function countByType(result: ImportResult): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of result.items) counts[item.type] = (counts[item.type] ?? 0) + 1;
  return counts;
}
