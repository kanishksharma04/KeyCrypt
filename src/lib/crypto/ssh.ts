import { bufferToBase64, bytesToString, fromBase64 } from "./utils";

// SSH keys stored as vault items (SSH_KEY). Everything runs in the browser.
//
// - sshKeyFingerprint(): OpenSSH's SHA-256 fingerprint of a public key,
//   "SHA256:" + unpadded base64 of SHA-256(key blob), the same as
//   `ssh-keygen -lf key.pub`.
// - sshPublicKeyFromPrivateKey(): reads the public key out of an OpenSSH
//   private key ("-----BEGIN OPENSSH PRIVATE KEY-----"). The openssh-key-v1
//   format stores the public key unencrypted in its header, so this works for
//   passphrase-protected keys too, without the passphrase. Nothing is decrypted.

/** Supported key types → how many wire strings follow the type in the key blob. */
const KEY_FIELDS: Record<string, number> = {
  "ssh-ed25519": 1, // 32-byte key
  "ssh-rsa": 2, // e, n
  "ssh-dss": 4, // p, q, g, y
  "ecdsa-sha2-nistp256": 2, // curve, point
  "ecdsa-sha2-nistp384": 2,
  "ecdsa-sha2-nistp521": 2,
  "sk-ssh-ed25519@openssh.com": 2, // key, application
  "sk-ecdsa-sha2-nistp256@openssh.com": 3, // curve, point, application
};
const isKeyType = (type: string) => Object.hasOwn(KEY_FIELDS, type);

const OPENSSH_MAGIC = "openssh-key-v1\0";
const PEM_BEGIN = "-----BEGIN OPENSSH PRIVATE KEY-----";
const PEM_END = "-----END OPENSSH PRIVATE KEY-----";

/** The text between the PEM markers, or null. indexOf keeps it linear (no regex backtracking). */
function pemBody(text: string): string | null {
  const start = text.indexOf(PEM_BEGIN);
  if (start < 0) return null;
  const end = text.indexOf(PEM_END, start + PEM_BEGIN.length);
  return end < 0 ? null : text.slice(start + PEM_BEGIN.length, end);
}

export class SshKeyFormatError extends Error {
  constructor(message = "Not an SSH public key.") {
    super(message);
    this.name = "SshKeyFormatError";
  }
}

/** Reads SSH wire-format strings (uint32 big-endian length, then bytes). */
class SshReader {
  private offset = 0;
  constructor(private readonly bytes: Uint8Array) {}

  string(): Uint8Array {
    if (this.offset + 4 > this.bytes.length) throw new SshKeyFormatError();
    const view = new DataView(this.bytes.buffer, this.bytes.byteOffset + this.offset, 4);
    const length = view.getUint32(0);
    this.offset += 4;
    if (length > this.bytes.length - this.offset) throw new SshKeyFormatError();
    const out = this.bytes.subarray(this.offset, this.offset + length);
    this.offset += length;
    return out;
  }

  get atEnd(): boolean {
    return this.offset === this.bytes.length;
  }

  uint32(): number {
    if (this.offset + 4 > this.bytes.length) throw new SshKeyFormatError();
    const value = new DataView(this.bytes.buffer, this.bytes.byteOffset + this.offset, 4).getUint32(
      0
    );
    this.offset += 4;
    return value;
  }
}

function decodeBase64(b64: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) throw new SshKeyFormatError();
  try {
    return fromBase64(b64);
  } catch {
    throw new SshKeyFormatError();
  }
}

/** Split and check "<type> <base64 blob> [comment]"; the blob must start with the same type. */
export function parseSshPublicKey(line: string): {
  type: string;
  blob: Uint8Array<ArrayBuffer>;
  comment: string;
} {
  const [type = "", b64 = "", ...rest] = line.trim().split(/\s+/);
  if (!isKeyType(type)) throw new SshKeyFormatError();
  const blob = decodeBase64(b64);
  if (keyBlobType(blob) !== type) throw new SshKeyFormatError();
  return { type, blob, comment: rest.join(" ") };
}

/** The type of a complete key blob (every field present, nothing after); throws otherwise. */
function keyBlobType(blob: Uint8Array): string {
  const reader = new SshReader(blob);
  const type = bytesToString(reader.string());
  const fields = KEY_FIELDS[type];
  if (fields === undefined) throw new SshKeyFormatError();
  for (let i = 0; i < fields; i++) {
    const field = reader.string();
    if (field.length === 0) throw new SshKeyFormatError();
    if (i === 0 && type === "ssh-ed25519" && field.length !== 32) throw new SshKeyFormatError();
  }
  if (!reader.atEnd) throw new SshKeyFormatError();
  return type;
}

/** "SHA256:…" for a public key line, as `ssh-keygen -lf` prints it. */
export async function sshKeyFingerprint(publicKey: string): Promise<string> {
  const { blob } = parseSshPublicKey(publicKey);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", blob.buffer);
  return `SHA256:${bufferToBase64(digest).replace(/=+$/, "")}`;
}

/**
 * The public key ("<type> <base64>") inside an OpenSSH private key, or null
 * if the text isn't one (e.g. an old PEM "BEGIN RSA PRIVATE KEY" file, whose
 * public key can't be read without parsing the private key itself).
 */
export function sshPublicKeyFromPrivateKey(privateKey: string): string | null {
  const body = pemBody(privateKey);
  if (body === null) return null;
  try {
    const bytes = decodeBase64(body.replace(/\s+/g, ""));
    if (bytesToString(bytes.subarray(0, OPENSSH_MAGIC.length)) !== OPENSSH_MAGIC) return null;
    const reader = new SshReader(bytes.subarray(OPENSSH_MAGIC.length));
    reader.string(); // cipher name (e.g. "none", "aes256-ctr")
    reader.string(); // KDF name (e.g. "none", "bcrypt")
    reader.string(); // KDF options
    if (reader.uint32() < 1) return null; // number of keys
    const blob = reader.string(); // the first public key, unencrypted
    const type = keyBlobType(blob);
    return `${type} ${bufferToBase64(new Uint8Array(blob).buffer)}`;
  } catch {
    return null;
  }
}
