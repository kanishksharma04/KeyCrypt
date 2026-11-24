import { decryptItem, encryptItem } from "./encryption";
import type { EncryptedPayload } from "./types";
import { bufferToBase64, stringToBytes } from "./utils";

// The vault manifest: what the browser last wrote, so it can tell when the
// server serves something else (docs/adr/0003-vault-integrity.md).
//
//   manifest   = JSON([1, counter, items, folders])
//   items      = [[id, type, hash, folderId | null, favorite 0|1, deletedAt | null], ...] (sorted by id)
//   hash       = base64(first 16 bytes of SHA-256(iv + "|" + ciphertext)) of the item's row
//   folders    = [folderId, ...] (sorted)
//   stored     = AES-GCM(vaultKey, iv, manifest, AAD = "kc:v2-manifest|" + userId + "|" + counter)
//
// The vault key is non-extractable, so the manifest is authenticated by
// AES-GCM under it (with its own AAD prefix) rather than an HMAC under a
// derived key. The counter is in the AAD, so the server can't pair a manifest
// with another counter; the browser remembers the highest counter it has seen.

const SEPARATOR = "|";
const MANIFEST_AAD_PREFIX = "kc:v2-manifest";
const FORMAT = 1;

export interface ManifestEntry {
  id: string;
  type: string;
  /** itemHash() of the row's iv and ciphertext. */
  hash: string;
  folderId: string | null;
  favorite: boolean;
  /** ISO time the item went to Trash, or null. */
  deletedAt: string | null;
}

export interface VaultManifest {
  counter: number;
  items: ManifestEntry[];
  folders: string[];
}

/** Thrown when a stored manifest can't be opened or isn't well formed. */
export class ManifestError extends Error {
  constructor(message = "The vault manifest can't be opened.") {
    super(message);
    this.name = "ManifestError";
  }
}

export function manifestAad(userId: string, counter: number): string {
  if (!userId || userId.includes(SEPARATOR) || !Number.isSafeInteger(counter) || counter < 0) {
    throw new Error("Invalid AAD component");
  }
  return [MANIFEST_AAD_PREFIX, userId, String(counter)].join(SEPARATOR);
}

/** The manifest's fingerprint of one stored item: its exact IV and ciphertext. */
export async function itemHash(row: { ciphertext: string; iv: string }): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    stringToBytes(`${row.iv}${SEPARATOR}${row.ciphertext}`).buffer
  );
  return bufferToBase64(digest.slice(0, 16));
}

const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The canonical form: sorted, compact, the same bytes for the same contents. */
export function encodeManifest(m: VaultManifest): unknown[] {
  return [
    FORMAT,
    m.counter,
    [...m.items]
      .sort(byId)
      .map((e) => [e.id, e.type, e.hash, e.folderId, e.favorite ? 1 : 0, e.deletedAt]),
    [...m.folders].sort(),
  ];
}

const isStr = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const isStrOrNull = (v: unknown): v is string | null => v === null || isStr(v);

function decodeManifest(raw: unknown, counter: number): VaultManifest {
  if (!Array.isArray(raw) || raw[0] !== FORMAT || raw[1] !== counter) throw new ManifestError();
  const [, , items, folders] = raw as [number, number, unknown, unknown];
  if (!Array.isArray(items) || !Array.isArray(folders) || !folders.every(isStr)) {
    throw new ManifestError();
  }
  return {
    counter,
    folders: folders as string[],
    items: items.map((e: unknown) => {
      if (!Array.isArray(e) || e.length !== 6) throw new ManifestError();
      const [id, type, hash, folderId, favorite, deletedAt] = e as unknown[];
      if (!isStr(id) || !isStr(type) || !isStr(hash) || !isStrOrNull(folderId)) {
        throw new ManifestError();
      }
      if ((favorite !== 0 && favorite !== 1) || !isStrOrNull(deletedAt)) throw new ManifestError();
      return { id, type, hash, folderId, favorite: favorite === 1, deletedAt };
    }),
  };
}

/** Encrypt the manifest under the vault key, bound to the user and its counter. */
export function sealManifest(
  vaultKey: CryptoKey,
  manifest: VaultManifest,
  userId: string
): Promise<EncryptedPayload> {
  return encryptItem(vaultKey, encodeManifest(manifest), manifestAad(userId, manifest.counter));
}

/** Decrypt and check a stored manifest. Throws ManifestError if it was changed or moved. */
export async function openManifest(
  vaultKey: CryptoKey,
  stored: EncryptedPayload & { counter: number },
  userId: string
): Promise<VaultManifest> {
  let raw: unknown;
  try {
    raw = await decryptItem<unknown>(vaultKey, stored, manifestAad(userId, stored.counter));
  } catch {
    throw new ManifestError();
  }
  return decodeManifest(raw, stored.counter);
}
