import { argon2d, argon2id } from "hash-wasm";

// KeePass databases (KDBX 4, and 3.1), opened in the browser for import with
// kdbxweb (MIT, pinned exactly, loaded only when needed). kdbxweb does the
// KDBX decryption itself (AES or ChaCha20, HMAC checks); KeyCrypt supplies the
// Argon2 it needs (hash-wasm, as for vaults) with bounds on the file's
// parameters. Why this one library sits outside this folder: docs/security-review.md, §1.

export class KdbxImportError extends Error {}

export interface KdbxEntry {
  title: string;
  username: string;
  password: string;
  url: string;
  notes: string;
  /** An otpauth:// link (KeePassXC's "otp" field), or "". */
  otp: string;
  /** Group path under the root, e.g. "Work/Servers"; null at the root. */
  group: string | null;
}

/** KDBX files start with 0x9AA2D903 0xB54BFB67 (little-endian). */
export function isKdbx(bytes: Uint8Array): boolean {
  const sig = [0x03, 0xd9, 0xa2, 0x9a, 0x67, 0xfb, 0x4b, 0xb5];
  return sig.every((b, i) => bytes[i] === b);
}

/** The Argon2 hook kdbxweb calls, with bounds. Exported for tests only (not in index.ts). */
export async function argon2(
  password: ArrayBuffer,
  salt: ArrayBuffer,
  memoryKiB: number,
  iterations: number,
  length: number,
  parallelism: number,
  type: number,
  version: number
): Promise<ArrayBuffer> {
  const ok =
    version === 0x13 &&
    (type === 0 || type === 2) &&
    memoryKiB >= 8 &&
    memoryKiB <= 1_048_576 &&
    iterations >= 1 &&
    iterations <= 100 &&
    parallelism >= 1 &&
    parallelism <= 16 &&
    length >= 16 &&
    length <= 64;
  if (!ok) throw new KdbxImportError("This database uses key settings KeyCrypt can't open.");
  const params = {
    password: new Uint8Array(password),
    salt: new Uint8Array(salt),
    memorySize: memoryKiB,
    iterations,
    parallelism,
    hashLength: length,
    outputType: "binary" as const,
  };
  const hash = await (type === 2 ? argon2id(params) : argon2d(params));
  return new Uint8Array(hash).buffer;
}

/** Every entry outside the recycle bin, with its fields as plain text. */
export async function readKdbx(data: ArrayBuffer, password: string): Promise<KdbxEntry[]> {
  const kdbxweb = await import("kdbxweb");
  kdbxweb.CryptoEngine.setArgon2Impl(argon2);
  let db;
  try {
    const credentials = new kdbxweb.Credentials(kdbxweb.ProtectedValue.fromString(password));
    db = await kdbxweb.Kdbx.load(data, credentials);
  } catch (err) {
    if (err instanceof KdbxImportError) throw err;
    const code = (err as { code?: string }).code;
    throw new KdbxImportError(
      code === kdbxweb.Consts.ErrorCodes.InvalidKey
        ? "Wrong password for this KeePass database."
        : "This isn't a KeePass database KeyCrypt can read."
    );
  }
  const text = (v: unknown) =>
    v instanceof kdbxweb.ProtectedValue ? v.getText() : typeof v === "string" ? v : "";
  const bin = db.meta.recycleBinUuid?.id;
  const out: KdbxEntry[] = [];
  const walk = (group: (typeof db.groups)[number], path: string | null) => {
    if (bin && group.uuid.id === bin) return;
    for (const e of group.entries) {
      const f = (name: string) => text(e.fields.get(name));
      out.push({
        title: f("Title"),
        username: f("UserName"),
        password: f("Password"),
        url: f("URL"),
        notes: f("Notes"),
        otp: f("otp"),
        group: path,
      });
    }
    for (const g of group.groups) walk(g, path ? `${path}/${g.name ?? ""}` : (g.name ?? ""));
  };
  const root = db.groups[0];
  if (root) walk(root, null);
  return out;
}
