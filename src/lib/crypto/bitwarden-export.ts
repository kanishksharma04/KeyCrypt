import { argon2idOffMainThread } from "./kdf";
import { bytesToString, fromBase64, stringToBytes } from "./utils";

// Bitwarden's password-protected export (a JSON file with "passwordProtected":
// true), decrypted in the browser for import. Format, from Bitwarden's clients
// (base-vault-export.service.ts) and SDK (bitwarden-crypto kdf.rs):
//
//   key   = PBKDF2-SHA256(password, UTF-8(salt), kdfIterations)              kdfType 0
//         | Argon2id(password, SHA-256(UTF-8(salt)), t, m MiB, p) (32 bytes)  kdfType 1
//   enc   = HKDF-Expand(key, "enc", 32);  mac = HKDF-Expand(key, "mac", 32)
//   field = "2." + b64(iv) + "|" + b64(AES-256-CBC(enc, iv, text)) + "|" + b64(HMAC-SHA256(mac, iv || ct))
//
// The KDF parameters come from the file, so they are bounds-checked first.

export class BitwardenExportError extends Error {}

const BOUNDS = {
  pbkdf2: [5_000, 2_000_000],
  iterations: [2, 10],
  memoryMiB: [16, 1024],
  parallelism: [1, 16],
} as const;

const inRange = (v: unknown, [min, max]: readonly [number, number]) =>
  Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

/** A Bitwarden export with "encrypted" and "passwordProtected" set. */
export function isBitwardenPasswordProtected(value: unknown): boolean {
  const v = value as { encrypted?: unknown; passwordProtected?: unknown } | null;
  return v?.encrypted === true && v?.passwordProtected === true;
}

async function expand(prk: ArrayBuffer, info: string): Promise<ArrayBuffer> {
  // HKDF-Expand with one block: T(1) = HMAC(PRK, info || 0x01).
  const key = await crypto.subtle.importKey("raw", prk, { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  return crypto.subtle.sign("HMAC", key, stringToBytes(`${info}\u0001`).buffer);
}

async function exportKeys(password: string, f: Record<string, unknown>) {
  const salt = typeof f.salt === "string" ? stringToBytes(f.salt) : null;
  if (!salt?.length) throw new BitwardenExportError("This Bitwarden export has no salt.");
  let prk: ArrayBuffer;
  if (f.kdfType === 0 && inRange(f.kdfIterations, BOUNDS.pbkdf2)) {
    const base = await crypto.subtle.importKey(
      "raw",
      stringToBytes(password).buffer,
      "PBKDF2",
      false,
      ["deriveBits"]
    );
    prk = await crypto.subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", salt: salt.buffer, iterations: f.kdfIterations as number },
      base,
      256
    );
  } else if (
    f.kdfType === 1 &&
    inRange(f.kdfIterations, BOUNDS.iterations) &&
    inRange(f.kdfMemory, BOUNDS.memoryMiB) &&
    inRange(f.kdfParallelism, BOUNDS.parallelism)
  ) {
    const hashedSalt = new Uint8Array(await crypto.subtle.digest("SHA-256", salt.buffer));
    const bits = await argon2idOffMainThread(password, hashedSalt, {
      iterations: f.kdfIterations as number,
      memoryKiB: (f.kdfMemory as number) * 1024,
      parallelism: f.kdfParallelism as number,
      hashLength: 32,
    });
    prk = new Uint8Array(bits).buffer;
  } else {
    throw new BitwardenExportError("This Bitwarden export uses key settings KeyCrypt can't open.");
  }
  const [enc, mac] = await Promise.all([expand(prk, "enc"), expand(prk, "mac")]);
  return {
    enc: await crypto.subtle.importKey("raw", enc, "AES-CBC", false, ["decrypt"]),
    mac: await crypto.subtle.importKey("raw", mac, { name: "HMAC", hash: "SHA-256" }, false, [
      "verify",
    ]),
  };
}

async function decryptField(field: unknown, keys: Awaited<ReturnType<typeof exportKeys>>) {
  const m = typeof field === "string" ? /^2\.([^|]+)\|([^|]+)\|([^|]+)$/.exec(field) : null;
  if (!m) throw new BitwardenExportError("This Bitwarden export is damaged.");
  const [iv, ct, mac] = [fromBase64(m[1]!), fromBase64(m[2]!), fromBase64(m[3]!)];
  const signed = new Uint8Array(iv.length + ct.length);
  signed.set(iv);
  signed.set(ct, iv.length);
  if (!(await crypto.subtle.verify("HMAC", keys.mac, mac.buffer, signed.buffer))) return null;
  return bytesToString(
    await crypto.subtle.decrypt({ name: "AES-CBC", iv: iv.buffer }, keys.enc, ct.buffer)
  );
}

/**
 * The plain JSON export inside a password-protected Bitwarden export. Throws
 * BitwardenExportError for a wrong password, damaged file or unusual settings.
 */
export async function decryptBitwardenExport(text: string, password: string): Promise<string> {
  let file: Record<string, unknown>;
  try {
    file = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new BitwardenExportError("The file isn't valid JSON.");
  }
  if (!isBitwardenPasswordProtected(file)) {
    throw new BitwardenExportError("This isn't a password-protected Bitwarden export.");
  }
  const keys = await exportKeys(password, file);
  if ((await decryptField(file.encKeyValidation_DO_NOT_EDIT, keys)) === null) {
    throw new BitwardenExportError("Wrong password for this Bitwarden export.");
  }
  const data = await decryptField(file.data, keys);
  if (data === null) throw new BitwardenExportError("This Bitwarden export is damaged.");
  return data;
}
