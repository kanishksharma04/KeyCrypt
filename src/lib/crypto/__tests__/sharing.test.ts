import { describe, expect, it } from "vitest";
import {
  fromBase64,
  generateSharingKeyPair,
  generateVaultKey,
  importSharingPublicKey,
  isValidSharingPublicKey,
  openShare,
  sealShare,
  shareAad,
  ShareDecryptionError,
  sharingKeyFingerprint,
  SHARING_PUBLIC_KEY_LENGTH,
  toBase64,
  unwrapSharingPrivateKey,
  rewrapSharingPrivateKey,
  type SealedShare,
  type ShareContext,
} from "../index";

const OWNER = "cowner00000000000000000001";
const BOB = "cbob0000000000000000000001";
const CAROL = "ccarol00000000000000000001";
const SHARE_ID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const CTX: ShareContext = { shareId: SHARE_ID, ownerId: OWNER, recipientId: BOB, type: "LOGIN" };
const PAYLOAD = { name: "Bank", secret: { username: "alice", password: "hunter2-but-longer" } };

async function recipient(userId: string) {
  const vaultKey = await generateVaultKey();
  const { record, privateKey } = await generateSharingKeyPair(vaultKey, userId);
  return { vaultKey, record, privateKey };
}

/** Flip one bit of a base64 field. */
function tamper(b64: string, at = 0): string {
  const bytes = fromBase64(b64);
  bytes[at] = (bytes[at] ?? 0) ^ 1;
  return toBase64(bytes);
}

describe("sharing key pairs", () => {
  it("are P-256 public keys in SPKI form, with the private key encrypted under the vault key", async () => {
    const { record } = await recipient(BOB);
    expect(record.publicKey).toHaveLength(SHARING_PUBLIC_KEY_LENGTH);
    const pub = await importSharingPublicKey(record.publicKey);
    expect(pub.algorithm).toMatchObject({ name: "ECDH", namedCurve: "P-256" });
    expect(fromBase64(record.privateKeyIv)).toHaveLength(12);
    expect(await isValidSharingPublicKey(record.publicKey)).toBe(true);
  });

  it("unwrap only with the same vault key and user id (AAD), as a non-extractable key", async () => {
    const { vaultKey, record } = await recipient(BOB);
    const key = await unwrapSharingPrivateKey(record, vaultKey, BOB);
    expect(key.extractable).toBe(false);
    expect(key.usages).toEqual(["deriveBits"]);

    await expect(unwrapSharingPrivateKey(record, vaultKey, CAROL)).rejects.toBeInstanceOf(
      ShareDecryptionError
    );
    await expect(
      unwrapSharingPrivateKey(record, await generateVaultKey(), BOB)
    ).rejects.toBeInstanceOf(ShareDecryptionError);
    await expect(
      unwrapSharingPrivateKey(
        { ...record, wrappedPrivateKey: tamper(record.wrappedPrivateKey) },
        vaultKey,
        BOB
      )
    ).rejects.toBeInstanceOf(ShareDecryptionError);
  });

  it("move to a new vault key on rotation: same key pair, old vault key no longer opens it", async () => {
    const { vaultKey, record } = await recipient(BOB);
    const newVaultKey = await generateVaultKey();
    const rewrapped = await rewrapSharingPrivateKey(record, vaultKey, newVaultKey, BOB);
    expect(rewrapped.privateKeyIv).not.toBe(record.privateKeyIv);
    const moved = { ...record, ...rewrapped };

    // A share sealed for the unchanged public key still opens with the moved private key.
    const sealed = await sealShare(PAYLOAD, record.publicKey, CTX);
    const key = await unwrapSharingPrivateKey(moved, newVaultKey, BOB);
    expect(await openShare(sealed, key, record.publicKey, CTX)).toEqual(PAYLOAD);

    await expect(unwrapSharingPrivateKey(moved, vaultKey, BOB)).rejects.toBeInstanceOf(
      ShareDecryptionError
    );
    // The wrong old key, or another user's AAD, is refused.
    await expect(
      rewrapSharingPrivateKey(record, newVaultKey, newVaultKey, BOB)
    ).rejects.toBeInstanceOf(ShareDecryptionError);
    await expect(
      rewrapSharingPrivateKey(record, vaultKey, newVaultKey, CAROL)
    ).rejects.toBeInstanceOf(ShareDecryptionError);
  });

  it("rejects malformed public keys", async () => {
    expect(await isValidSharingPublicKey("")).toBe(false);
    expect(await isValidSharingPublicKey("A".repeat(SHARING_PUBLIC_KEY_LENGTH))).toBe(false);
    const { record } = await recipient(BOB);
    // A point that isn't on the curve.
    expect(await isValidSharingPublicKey(tamper(record.publicKey, 80))).toBe(false);
  });
});

describe("fingerprints", () => {
  it("are 16 groups of 4 hex digits of SHA-256(SPKI), the same for the same key", async () => {
    const { record } = await recipient(BOB);
    const fp = await sharingKeyFingerprint(record.publicKey);
    expect(fp).toMatch(/^([0-9A-F]{4} ){15}[0-9A-F]{4}$/);
    expect(await sharingKeyFingerprint(record.publicKey)).toBe(fp);

    const other = await recipient(BOB);
    expect(await sharingKeyFingerprint(other.record.publicKey)).not.toBe(fp);
  });
});

describe("sealing and opening a share", () => {
  it("round-trips for the recipient, under a fresh item key and ephemeral key each time", async () => {
    const bob = await recipient(BOB);
    const a = await sealShare(PAYLOAD, bob.record.publicKey, CTX);
    const b = await sealShare(PAYLOAD, bob.record.publicKey, CTX);
    expect(await openShare(a, bob.privateKey, bob.record.publicKey, CTX)).toEqual(PAYLOAD);
    expect(a.ephemeralPublicKey).not.toBe(b.ephemeralPublicKey);
    expect(a.wrappedKey).not.toBe(b.wrappedKey);
    expect(a.ciphertext).not.toContain("hunter2");
  });

  it("works with the private key unwrapped from storage", async () => {
    const bob = await recipient(BOB);
    const sealed = await sealShare(PAYLOAD, bob.record.publicKey, CTX);
    const stored = await unwrapSharingPrivateKey(bob.record, bob.vaultKey, BOB);
    expect(await openShare(sealed, stored, bob.record.publicKey, CTX)).toEqual(PAYLOAD);
  });

  it("can't be opened by anyone else", async () => {
    const bob = await recipient(BOB);
    const carol = await recipient(CAROL);
    const sealed = await sealShare(PAYLOAD, bob.record.publicKey, CTX);
    await expect(
      openShare(sealed, carol.privateKey, carol.record.publicKey, { ...CTX, recipientId: CAROL })
    ).rejects.toBeInstanceOf(ShareDecryptionError);
    // Carol's private key with Bob's public key (and Bob's context) fails too.
    await expect(
      openShare(sealed, carol.privateKey, bob.record.publicKey, CTX)
    ).rejects.toBeInstanceOf(ShareDecryptionError);
  });

  it("is bound to its row: share id, owner, recipient and type (AAD)", async () => {
    const bob = await recipient(BOB);
    const sealed = await sealShare(PAYLOAD, bob.record.publicKey, CTX);
    const moved: ShareContext[] = [
      { ...CTX, shareId: "11111111-1111-4111-8111-111111111111" },
      { ...CTX, ownerId: CAROL },
      { ...CTX, type: "SECURE_NOTE" },
    ];
    for (const ctx of moved) {
      await expect(
        openShare(sealed, bob.privateKey, bob.record.publicKey, ctx)
      ).rejects.toBeInstanceOf(ShareDecryptionError);
    }
  });

  it("detects tampering with any stored field", async () => {
    const bob = await recipient(BOB);
    const sealed = await sealShare(PAYLOAD, bob.record.publicKey, CTX);
    const fields: (keyof SealedShare)[] = ["ciphertext", "iv", "wrappedKey", "wrapIv"];
    for (const field of fields) {
      const broken = { ...sealed, [field]: tamper(sealed[field]) };
      await expect(
        openShare(broken, bob.privateKey, bob.record.publicKey, CTX)
      ).rejects.toBeInstanceOf(ShareDecryptionError);
    }
    // A substituted ephemeral key (a different valid point) fails as well.
    const other = await sealShare(PAYLOAD, bob.record.publicKey, CTX);
    await expect(
      openShare(
        { ...sealed, ephemeralPublicKey: other.ephemeralPublicKey },
        bob.privateKey,
        bob.record.publicKey,
        CTX
      )
    ).rejects.toBeInstanceOf(ShareDecryptionError);
  });

  it("refuses to seal for a malformed public key", async () => {
    await expect(sealShare(PAYLOAD, "not-a-key", CTX)).rejects.toBeInstanceOf(ShareDecryptionError);
  });
});

describe("shareAad", () => {
  it("is labelled and refuses separators or empty parts", () => {
    expect(shareAad(CTX)).toBe(`kc:v2-share|${SHARE_ID}|${OWNER}|${BOB}|LOGIN`);
    expect(() => shareAad({ ...CTX, ownerId: "" })).toThrow("Invalid AAD component");
    expect(() => shareAad({ ...CTX, type: "LOGIN|X" })).toThrow("Invalid AAD component");
  });
});
