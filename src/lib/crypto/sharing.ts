import { generateIv } from "./key-derivation";
import { bufferToBase64, bytesToString, fromBase64, stringToBytes, toBase64 } from "./utils";

// Read-only item sharing between KeyCrypt users.
//
// Each user who turns sharing on gets a key pair generated in this browser:
//
//   publicKey          = ECDH P-256 public key, SPKI, base64 (stored in plain text,
//                        handed to people who share with this user)
//   wrappedPrivateKey  = AES-GCM(vaultKey, iv, PKCS#8 private key,
//                        AAD = "kc:v2-sharing-key|" + userId)
//
// Sharing an item (owner → recipient):
//
//   itemKey     = fresh random AES-256-GCM key, one per share
//   ciphertext  = AES-GCM(itemKey, iv, JSON({ name, secret }), AAD = shareAad(...))
//   ephemeral   = a fresh ECDH P-256 key pair, thrown away afterwards
//   shared      = ECDH(ephemeral.private, recipient.public)
//   kek         = HKDF-SHA-256(shared, salt = "keycrypt:share:v1",
//                   info = "keycrypt:share-kek:v1|" + shareId + "|" + recipientId + "|"
//                          + ephemeral SPKI + "|" + recipient SPKI)
//   wrappedKey  = AES-GCM(kek, wrapIv, raw itemKey, AAD = shareAad(...))
//
// The recipient recomputes `shared` with their private key and the stored
// ephemeral public key. The server holds only ciphertext, the two public keys
// and the wrapped item key.
//
// Who sent it: each user with sharing on also has an ECDSA P-256 signing key
// pair (private key under the vault key, AAD "kc:v2-signing-key|" + userId).
// The owner signs shareSignatureMessage() (the share AAD, SHA-256 of the
// ciphertext, both IVs, the wrapped key and the ephemeral public key), and the
// recipient verifies it with the owner's signing public key. A share the
// server made up, or changed, fails verification or has no signature.
//
// Why ECDH P-256 and not X25519: Web Crypto only gained X25519 in Chrome/Edge 133
// (2025), Firefox 130 and Safari 17. KeyCrypt targets Next.js's default browsers
// (Chrome/Edge/Firefox 111+, Safari 16.4+) and the extension in Chrome and
// Firefox, and older versions there would fail to generate or use keys. P-256 has
// been in every Web Crypto implementation for years, and its point validation
// on import is done by the browser. Both curves give ~128-bit security.
//
// What this does NOT protect against: the server choosing which public keys to
// return for an email. People should compare sharingKeyFingerprint() (which
// covers both of a user's public keys) out of band (see docs/threat-model.md).

const CURVE = { name: "ECDH", namedCurve: "P-256" } as const;
const AES_GCM_256 = { name: "AES-GCM", length: 256 } as const;
const SEPARATOR = "|";
const SIGNING_CURVE = { name: "ECDSA", namedCurve: "P-256" } as const;
const SIGNATURE_ALGORITHM = { name: "ECDSA", hash: "SHA-256" } as const;
const KEY_PAIR_AAD_PREFIX = "kc:v2-sharing-key";
const SIGNING_KEY_AAD_PREFIX = "kc:v2-signing-key";
const SHARE_SIGNATURE_PREFIX = "kc:v2-share-sig";
const SHARE_AAD_PREFIX = "kc:v2-share";
const SHARE_HKDF_SALT = "keycrypt:share:v1";
const SHARE_HKDF_INFO = "keycrypt:share-kek:v1";

/** Base64 length of a P-256 public key in SPKI form (91 bytes). */
export const SHARING_PUBLIC_KEY_LENGTH = 124;

/** What the server stores for a user's sharing key pair (all base64). */
export interface SharingKeyPairRecord {
  publicKey: string;
  wrappedPrivateKey: string;
  privateKeyIv: string;
}

/** A user's share-signing key pair as stored (all base64; the private key under the vault key). */
export interface SigningKeyRecord {
  signingPublicKey: string;
  wrappedSigningKey: string;
  signingKeyIv: string;
}

/** What the server stores for one share (all base64). */
export interface SealedShare {
  ciphertext: string;
  iv: string;
  ephemeralPublicKey: string;
  wrappedKey: string;
  wrapIv: string;
}

export interface ShareContext {
  shareId: string;
  ownerId: string;
  recipientId: string;
  type: string;
}

/** Thrown when a share or a sharing private key can't be opened (wrong key or tampered data). */
export class ShareDecryptionError extends Error {
  constructor(message = "This shared item can't be opened.") {
    super(message);
    this.name = "ShareDecryptionError";
  }
}

function checkParts(parts: string[]): void {
  for (const part of parts) {
    if (!part || part.includes(SEPARATOR)) throw new Error("Invalid AAD component");
  }
}

function keyPairAad(userId: string): ArrayBuffer {
  checkParts([userId]);
  return stringToBytes([KEY_PAIR_AAD_PREFIX, userId].join(SEPARATOR)).buffer;
}

function signingKeyAad(userId: string): ArrayBuffer {
  checkParts([userId]);
  return stringToBytes([SIGNING_KEY_AAD_PREFIX, userId].join(SEPARATOR)).buffer;
}

/**
 * "kc:v2-share|<shareId>|<ownerId>|<recipientId>|<type>": binds a share's
 * ciphertext and wrapped key to its own row, so the server can't move them to
 * another share, owner, recipient or item type.
 */
export function shareAad({ shareId, ownerId, recipientId, type }: ShareContext): string {
  checkParts([shareId, ownerId, recipientId, type]);
  return [SHARE_AAD_PREFIX, shareId, ownerId, recipientId, type].join(SEPARATOR);
}

/** Import (and validate) a base64 SPKI P-256 public key. */
export async function importSharingPublicKey(spki: string): Promise<CryptoKey> {
  try {
    return await globalThis.crypto.subtle.importKey(
      "spki",
      fromBase64(spki).buffer,
      CURVE,
      true,
      []
    );
  } catch {
    throw new ShareDecryptionError("Not a valid sharing public key.");
  }
}

/** Whether `spki` is a well-formed P-256 public key (used by the server to validate input). */
export async function isValidSharingPublicKey(spki: string): Promise<boolean> {
  if (spki.length !== SHARING_PUBLIC_KEY_LENGTH) return false;
  try {
    await importSharingPublicKey(spki);
    return true;
  } catch {
    return false;
  }
}

// ─── Private keys under the vault key ───────────────────────────────────────

/** AES-GCM(vaultKey, fresh iv, PKCS#8, aad); zeroes the PKCS#8 bytes afterwards. */
async function sealPkcs8(
  pkcs8: Uint8Array<ArrayBuffer>,
  vaultKey: CryptoKey,
  aad: ArrayBuffer
): Promise<{ wrapped: string; iv: string }> {
  try {
    const iv = generateIv();
    const wrapped = await globalThis.crypto.subtle.encrypt(
      { name: "AES-GCM", iv: iv.buffer, additionalData: aad },
      vaultKey,
      pkcs8.buffer
    );
    return { wrapped: bufferToBase64(wrapped), iv: toBase64(iv) };
  } finally {
    pkcs8.fill(0);
  }
}

async function openPkcs8(
  wrapped: string,
  iv: string,
  vaultKey: CryptoKey,
  aad: ArrayBuffer,
  what: string
): Promise<Uint8Array<ArrayBuffer>> {
  try {
    return new Uint8Array(
      await globalThis.crypto.subtle.decrypt(
        { name: "AES-GCM", iv: fromBase64(iv).buffer, additionalData: aad },
        vaultKey,
        fromBase64(wrapped).buffer
      )
    );
  } catch {
    throw new ShareDecryptionError(`Your ${what} can't be opened with this vault key.`);
  }
}

async function importPkcs8(
  pkcs8: Uint8Array<ArrayBuffer>,
  algorithm: typeof CURVE | typeof SIGNING_CURVE,
  usages: KeyUsage[]
): Promise<CryptoKey> {
  try {
    return await globalThis.crypto.subtle.importKey(
      "pkcs8",
      pkcs8.buffer,
      algorithm,
      false,
      usages
    );
  } finally {
    pkcs8.fill(0);
  }
}

async function newKeyPair(
  algorithm: typeof CURVE | typeof SIGNING_CURVE,
  usages: KeyUsage[],
  vaultKey: CryptoKey,
  aad: ArrayBuffer
): Promise<{ publicKey: string; wrapped: string; iv: string; privateKey: CryptoKey }> {
  // Extractable once, only to export it for wrapping below.
  const pair = await globalThis.crypto.subtle.generateKey(algorithm, true, usages);
  const spki = await globalThis.crypto.subtle.exportKey("spki", pair.publicKey);
  const pkcs8 = new Uint8Array(await globalThis.crypto.subtle.exportKey("pkcs8", pair.privateKey));
  // A private key can't verify; ECDH's only usage is deriveBits.
  const privateKey = await globalThis.crypto.subtle.importKey(
    "pkcs8",
    pkcs8.buffer,
    algorithm,
    false,
    usages.filter((u) => u !== "verify")
  );
  const { wrapped, iv } = await sealPkcs8(pkcs8, vaultKey, aad);
  return { publicKey: bufferToBase64(spki), wrapped, iv, privateKey };
}

/**
 * A new key pair for `userId`, with the private key encrypted under the vault
 * key. Returns the record to store and a non-extractable copy of the private
 * key for immediate use.
 */
export async function generateSharingKeyPair(
  vaultKey: CryptoKey,
  userId: string
): Promise<{ record: SharingKeyPairRecord; privateKey: CryptoKey }> {
  const k = await newKeyPair(CURVE, ["deriveBits"], vaultKey, keyPairAad(userId));
  return {
    record: { publicKey: k.publicKey, wrappedPrivateKey: k.wrapped, privateKeyIv: k.iv },
    privateKey: k.privateKey,
  };
}

/** Decrypt the user's sharing private key with the vault key (non-extractable result). */
export async function unwrapSharingPrivateKey(
  record: SharingKeyPairRecord,
  vaultKey: CryptoKey,
  userId: string
): Promise<CryptoKey> {
  const pkcs8 = await openPkcs8(
    record.wrappedPrivateKey,
    record.privateKeyIv,
    vaultKey,
    keyPairAad(userId),
    "sharing key"
  );
  return importPkcs8(pkcs8, CURVE, ["deriveBits"]);
}

/**
 * Vault-key rotation: decrypt the sharing private key with the old vault key
 * and encrypt it again under the new one, with the same AAD and a fresh IV.
 * The key pair itself (and so every share already sent to this user) is unchanged.
 */
export async function rewrapSharingPrivateKey(
  record: SharingKeyPairRecord,
  oldVaultKey: CryptoKey,
  newVaultKey: CryptoKey,
  userId: string
): Promise<Pick<SharingKeyPairRecord, "wrappedPrivateKey" | "privateKeyIv">> {
  const aad = keyPairAad(userId);
  const pkcs8 = await openPkcs8(
    record.wrappedPrivateKey,
    record.privateKeyIv,
    oldVaultKey,
    aad,
    "sharing key"
  );
  const { wrapped, iv } = await sealPkcs8(pkcs8, newVaultKey, aad);
  return { wrappedPrivateKey: wrapped, privateKeyIv: iv };
}

// ─── Signing keys (who sent a share) ────────────────────────────────────────

/**
 * A new ECDSA P-256 signing key pair for `userId`, the private key encrypted
 * under the vault key (AAD "kc:v2-signing-key|<userId>"). Created when sharing
 * is turned on, or on the next unlock for older key pairs.
 */
export async function generateSigningKeyPair(
  vaultKey: CryptoKey,
  userId: string
): Promise<{ record: SigningKeyRecord; privateKey: CryptoKey }> {
  const k = await newKeyPair(SIGNING_CURVE, ["sign", "verify"], vaultKey, signingKeyAad(userId));
  return {
    record: { signingPublicKey: k.publicKey, wrappedSigningKey: k.wrapped, signingKeyIv: k.iv },
    privateKey: k.privateKey,
  };
}

/** Decrypt the user's signing private key with the vault key (non-extractable, sign only). */
export async function unwrapSigningPrivateKey(
  record: SigningKeyRecord,
  vaultKey: CryptoKey,
  userId: string
): Promise<CryptoKey> {
  const pkcs8 = await openPkcs8(
    record.wrappedSigningKey,
    record.signingKeyIv,
    vaultKey,
    signingKeyAad(userId),
    "signing key"
  );
  return importPkcs8(pkcs8, SIGNING_CURVE, ["sign"]);
}

/** Vault-key rotation for the signing key: same key pair, private key under the new vault key. */
export async function rewrapSigningPrivateKey(
  record: SigningKeyRecord,
  oldVaultKey: CryptoKey,
  newVaultKey: CryptoKey,
  userId: string
): Promise<Pick<SigningKeyRecord, "wrappedSigningKey" | "signingKeyIv">> {
  const aad = signingKeyAad(userId);
  const pkcs8 = await openPkcs8(
    record.wrappedSigningKey,
    record.signingKeyIv,
    oldVaultKey,
    aad,
    "signing key"
  );
  const { wrapped, iv } = await sealPkcs8(pkcs8, newVaultKey, aad);
  return { wrappedSigningKey: wrapped, signingKeyIv: iv };
}

async function importSigningPublicKey(spki: string): Promise<CryptoKey> {
  return globalThis.crypto.subtle.importKey("spki", fromBase64(spki).buffer, SIGNING_CURVE, false, [
    "verify",
  ]);
}

/** Whether `spki` is a well-formed ECDSA P-256 public key (server-side input check). */
export async function isValidSigningPublicKey(spki: string): Promise<boolean> {
  if (spki.length !== SHARING_PUBLIC_KEY_LENGTH) return false;
  try {
    await importSigningPublicKey(spki);
    return true;
  } catch {
    return false;
  }
}

/**
 * The bytes an owner signs for a share:
 *   "kc:v2-share-sig|" + shareAad + "|" + hex(SHA-256(ciphertext)) + "|" + iv
 *   + "|" + wrappedKey + "|" + wrapIv + "|" + ephemeralPublicKey
 * so the signature covers the row it belongs to (AAD) and everything the
 * recipient decrypts. Base64 never contains "|".
 */
export async function shareSignatureMessage(
  sealed: SealedShare,
  ctx: ShareContext
): Promise<Uint8Array<ArrayBuffer>> {
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    fromBase64(sealed.ciphertext).buffer
  );
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  return stringToBytes(
    [
      SHARE_SIGNATURE_PREFIX,
      shareAad(ctx),
      hex,
      sealed.iv,
      sealed.wrappedKey,
      sealed.wrapIv,
      sealed.ephemeralPublicKey,
    ].join(SEPARATOR)
  );
}

/** The owner's ECDSA P-256 (SHA-256) signature over a share, 64 bytes (r || s), base64. */
export async function signShare(
  sealed: SealedShare,
  ctx: ShareContext,
  signingPrivateKey: CryptoKey
): Promise<string> {
  const message = await shareSignatureMessage(sealed, ctx);
  return bufferToBase64(
    await globalThis.crypto.subtle.sign(SIGNATURE_ALGORITHM, signingPrivateKey, message.buffer)
  );
}

/** True only when `signature` is the holder of `signingPublicKey`'s signature over this share. */
export async function verifyShareSignature(
  sealed: SealedShare,
  ctx: ShareContext,
  signature: string,
  signingPublicKey: string
): Promise<boolean> {
  try {
    const key = await importSigningPublicKey(signingPublicKey);
    const message = await shareSignatureMessage(sealed, ctx);
    return await globalThis.crypto.subtle.verify(
      SIGNATURE_ALGORITHM,
      key,
      fromBase64(signature).buffer,
      message.buffer
    );
  } catch {
    return false;
  }
}

/**
 * A short, comparable fingerprint of a user's sharing identity: SHA-256 of the
 * SPKI bytes (the encryption key, followed by the signing key when there is
 * one) as 16 groups of 4 hex digits. Both people read theirs out of band (in
 * person, a call) to make sure the server handed over the right keys.
 */
export async function sharingKeyFingerprint(spki: string, signingSpki?: string): Promise<string> {
  const enc = fromBase64(spki);
  const sig = signingSpki ? fromBase64(signingSpki) : new Uint8Array(0);
  const bytes = new Uint8Array(enc.length + sig.length);
  bytes.set(enc);
  bytes.set(sig, enc.length);
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", bytes.buffer));
  const hex = Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
  return (hex.match(/.{4}/g) ?? []).join(" ").toUpperCase();
}

async function shareKek(
  privateKey: CryptoKey,
  publicKey: CryptoKey,
  ephemeralSpki: string,
  recipientSpki: string,
  ctx: ShareContext
): Promise<CryptoKey> {
  const shared = await globalThis.crypto.subtle.deriveBits(
    { name: "ECDH", public: publicKey },
    privateKey,
    256
  );
  const material = await globalThis.crypto.subtle.importKey("raw", shared, "HKDF", false, [
    "deriveKey",
  ]);
  checkParts([ctx.shareId, ctx.recipientId]);
  const info = [SHARE_HKDF_INFO, ctx.shareId, ctx.recipientId, ephemeralSpki, recipientSpki].join(
    SEPARATOR
  );
  return globalThis.crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: stringToBytes(SHARE_HKDF_SALT).buffer,
      info: stringToBytes(info).buffer,
    },
    material,
    AES_GCM_256,
    false,
    ["wrapKey", "unwrapKey"]
  );
}

/** Encrypt `payload` so that only the holder of `recipientPublicKey`'s private key can read it. */
export async function sealShare(
  payload: unknown,
  recipientPublicKey: string,
  ctx: ShareContext
): Promise<SealedShare> {
  const aad = stringToBytes(shareAad(ctx)).buffer;
  const recipient = await importSharingPublicKey(recipientPublicKey);

  const itemKey = await globalThis.crypto.subtle.generateKey(AES_GCM_256, true, ["encrypt"]);
  const iv = generateIv();
  const ciphertext = await globalThis.crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv.buffer, additionalData: aad },
    itemKey,
    stringToBytes(JSON.stringify(payload)).buffer
  );

  const ephemeral = await globalThis.crypto.subtle.generateKey(CURVE, false, ["deriveBits"]);
  const ephemeralSpki = bufferToBase64(
    await globalThis.crypto.subtle.exportKey("spki", ephemeral.publicKey)
  );
  const kek = await shareKek(
    ephemeral.privateKey,
    recipient,
    ephemeralSpki,
    recipientPublicKey,
    ctx
  );
  const wrapIv = generateIv();
  const wrappedKey = await globalThis.crypto.subtle.wrapKey("raw", itemKey, kek, {
    name: "AES-GCM",
    iv: wrapIv.buffer,
    additionalData: aad,
  });

  return {
    ciphertext: bufferToBase64(ciphertext),
    iv: toBase64(iv),
    ephemeralPublicKey: ephemeralSpki,
    wrappedKey: bufferToBase64(wrappedKey),
    wrapIv: toBase64(wrapIv),
  };
}

/**
 * Decrypt a share with the recipient's private key. `recipientPublicKey` is
 * the recipient's own public key (bound into the KEK). Throws
 * ShareDecryptionError for a wrong key, a moved row or tampered data.
 */
export async function openShare<T = unknown>(
  sealed: SealedShare,
  recipientPrivateKey: CryptoKey,
  recipientPublicKey: string,
  ctx: ShareContext
): Promise<T> {
  const aad = stringToBytes(shareAad(ctx)).buffer;
  try {
    const ephemeral = await importSharingPublicKey(sealed.ephemeralPublicKey);
    const kek = await shareKek(
      recipientPrivateKey,
      ephemeral,
      sealed.ephemeralPublicKey,
      recipientPublicKey,
      ctx
    );
    const itemKey = await globalThis.crypto.subtle.unwrapKey(
      "raw",
      fromBase64(sealed.wrappedKey).buffer,
      kek,
      { name: "AES-GCM", iv: fromBase64(sealed.wrapIv).buffer, additionalData: aad },
      AES_GCM_256,
      false,
      ["decrypt"]
    );
    const plaintext = await globalThis.crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromBase64(sealed.iv).buffer, additionalData: aad },
      itemKey,
      fromBase64(sealed.ciphertext).buffer
    );
    return JSON.parse(bytesToString(plaintext)) as T;
  } catch {
    throw new ShareDecryptionError();
  }
}
