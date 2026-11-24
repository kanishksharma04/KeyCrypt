import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  decryptExport,
  decryptItem,
  deriveKek,
  derivePrfKek,
  deriveRecoveryKek,
  folderAad,
  formatRecoveryKey,
  fromBase64,
  itemAad,
  openShare,
  parseKdfConfig,
  parseRecoveryKey,
  rewrapSharingPrivateKey,
  itemHash,
  manifestAad,
  openManifest,
  shareSignatureMessage,
  unwrapSigningPrivateKey,
  verifyShareSignature,
  signShare,
  shareAad,
  sharingKeyFingerprint,
  unwrapSharingPrivateKey,
  unwrapVaultKey,
  vaultUnlockPrfInput,
  verifyVaultKey,
} from "../index";
import { computeTestVectors } from "../../../../scripts/lib/test-vectors.mjs";

// The published test vectors (docs/test-vectors.json) against the app's own
// implementation. The vectors come from an independent reference
// implementation (scripts/lib/test-vectors.mjs, Web Crypto + hash-wasm only),
// so these tests pin the formats: a change that breaks them breaks every
// existing vault, export or share.

const V = JSON.parse(
  readFileSync(resolve(__dirname, "../../../../docs/test-vectors.json"), "utf8")
) as Awaited<ReturnType<typeof computeTestVectors>>;

const hex = (s: string) => new Uint8Array(s.match(/../g)!.map((h) => parseInt(h, 16)));
const toHex = (b: ArrayBuffer) =>
  Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");

/** The vault key as a CryptoKey the app would hold (non-extractable, encrypt/decrypt). */
const vaultKey = () =>
  crypto.subtle.importKey("raw", hex(V.vaultKeyHex), "AES-GCM", false, ["encrypt", "decrypt"]);

/** Unwrap with the app's code and return the raw vault key bytes. */
async function unwrapToHex(wrappedKey: string, iv: string, kek: CryptoKey) {
  const key = await unwrapVaultKey({ wrappedKey, iv }, kek, { extractable: true });
  return toHex(await crypto.subtle.exportKey("raw", key));
}

describe("docs/test-vectors.json", () => {
  it("is exactly what the reference implementation produces", async () => {
    expect(await computeTestVectors()).toEqual(V);
  });
});

describe("the app's implementation matches the vectors", () => {
  it("master password → Argon2id KEK → unwraps the vault key; the verifier checks out", async () => {
    const v = V.masterPasswordKek;
    const config = parseKdfConfig(v.kdf, v.kdfParams);
    const kek = await deriveKek(v.masterPassword, fromBase64(v.saltBase64), config);
    expect(await unwrapToHex(v.wrappedVaultKeyBase64, v.wrapIvBase64, kek)).toBe(V.vaultKeyHex);

    const blob = {
      ciphertext: V.verificationBlob.ciphertextBase64,
      iv: V.verificationBlob.ivBase64,
    };
    expect(await verifyVaultKey(await vaultKey(), blob)).toBe(true);
  });

  it("item: AAD string and AES-256-GCM of { name, secret }", async () => {
    const v = V.item;
    expect(itemAad({ userId: V.userId, itemId: v.id, type: v.type })).toBe(v.aad);
    const opened = await decryptItem(
      await vaultKey(),
      { ciphertext: v.ciphertextBase64, iv: v.ivBase64 },
      v.aad
    );
    expect(opened).toEqual(JSON.parse(v.plaintextJson));
    expect(opened).toEqual({ name: v.name, secret: v.secret });
    // Any other row (AAD) fails.
    await expect(
      decryptItem(await vaultKey(), { ciphertext: v.ciphertextBase64, iv: v.ivBase64 }, `${v.aad}x`)
    ).rejects.toThrow();
  });

  it("rotation: the new key under the same KEK, the item re-sealed with the same AAD, the sharing key moved", async () => {
    const v = V.rotation;
    const raw = (h: string) =>
      crypto.subtle.importKey("raw", hex(h), "AES-GCM", false, ["encrypt", "decrypt"]);
    const kek = await crypto.subtle.importKey(
      "raw",
      hex(v.masterPasswordWrap.kekHex),
      "AES-GCM",
      false,
      ["wrapKey", "unwrapKey"]
    );
    expect(
      await unwrapToHex(
        v.masterPasswordWrap.wrappedVaultKeyBase64,
        v.masterPasswordWrap.wrapIvBase64,
        kek
      )
    ).toBe(v.newVaultKeyHex);

    const newKey = await raw(v.newVaultKeyHex);
    const item = { ciphertext: v.item.ciphertextBase64, iv: v.item.ivBase64 };
    expect(v.item.aad).toBe(V.item.aad);
    expect(await decryptItem(newKey, item, v.item.aad)).toEqual(JSON.parse(v.item.plaintextJson));
    await expect(decryptItem(await vaultKey(), item, v.item.aad)).rejects.toThrow();

    const s = v.sharingPrivateKey;
    const before = {
      publicKey: s.publicKeySpkiBase64,
      wrappedPrivateKey: s.oldCiphertextBase64,
      privateKeyIv: s.oldIvBase64,
    };
    const after = {
      ...before,
      wrappedPrivateKey: s.newCiphertextBase64,
      privateKeyIv: s.newIvBase64,
    };
    await expect(
      unwrapSharingPrivateKey(before, await vaultKey(), V.userId)
    ).resolves.toBeDefined();
    await expect(unwrapSharingPrivateKey(after, newKey, V.userId)).resolves.toBeDefined();
    await expect(unwrapSharingPrivateKey(after, await vaultKey(), V.userId)).rejects.toThrow();
    // The app's rewrap of the old record opens with the new key.
    const moved = {
      ...before,
      ...(await rewrapSharingPrivateKey(before, await vaultKey(), newKey, V.userId)),
    };
    await expect(unwrapSharingPrivateKey(moved, newKey, V.userId)).resolves.toBeDefined();
  });

  it("signed share: message bytes, the published signature, the stored signing key and the fingerprint", async () => {
    const v = V.shareSignature;
    const sh = V.sharing;
    const sealed = {
      ciphertext: sh.ciphertextBase64,
      iv: sh.ivBase64,
      ephemeralPublicKey: sh.ephemeralPublicKeySpkiBase64,
      wrappedKey: sh.wrappedKeyBase64,
      wrapIv: sh.wrapIvBase64,
    };
    const ctx = {
      shareId: sh.shareId,
      ownerId: sh.ownerId,
      recipientId: sh.recipientId,
      type: sh.type,
    };
    expect(new TextDecoder().decode(await shareSignatureMessage(sealed, ctx))).toBe(v.messageUtf8);
    expect(
      await verifyShareSignature(sealed, ctx, v.signatureBase64, v.signerPublicKeySpkiBase64)
    ).toBe(true);
    expect(
      await verifyShareSignature(
        { ...sealed, wrapIv: sh.ivBase64 },
        ctx,
        v.signatureBase64,
        v.signerPublicKeySpkiBase64
      )
    ).toBe(false);

    // The stored signing key opens with the vault key and signs verifiably.
    const record = {
      signingPublicKey: v.signerPublicKeySpkiBase64,
      wrappedSigningKey: v.wrappedSigningKeyBase64,
      signingKeyIv: v.signingKeyIvBase64,
    };
    const key = await unwrapSigningPrivateKey(record, await vaultKey(), sh.ownerId);
    const fresh = await signShare(sealed, ctx, key);
    expect(await verifyShareSignature(sealed, ctx, fresh, v.signerPublicKeySpkiBase64)).toBe(true);

    expect(
      await sharingKeyFingerprint(sh.recipientPublicKeySpkiBase64, v.signerPublicKeySpkiBase64)
    ).toBe(v.fingerprintBothKeys);
  });

  it("vault manifest: item hash, AAD, and the stored manifest opens to the expected entries", async () => {
    const v = V.manifest;
    expect(await itemHash({ iv: V.item.ivBase64, ciphertext: V.item.ciphertextBase64 })).toBe(
      v.itemHashBase64
    );
    expect(manifestAad(V.userId, v.counter)).toBe(v.aad);
    const opened = await openManifest(
      await vaultKey(),
      { ciphertext: v.ciphertextBase64, iv: v.ivBase64, counter: v.counter },
      V.userId
    );
    expect(opened).toEqual({
      counter: v.counter,
      items: [
        {
          id: V.item.id,
          type: V.item.type,
          hash: v.itemHashBase64,
          folderId: V.folder.id,
          favorite: true,
          deletedAt: null,
        },
      ],
      folders: [V.folder.id],
    });
    await expect(
      openManifest(
        await vaultKey(),
        { ciphertext: v.ciphertextBase64, iv: v.ivBase64, counter: v.counter + 1 },
        V.userId
      )
    ).rejects.toThrow();
  });

  it("folder: AAD string and AES-256-GCM of { name }", async () => {
    const v = V.folder;
    expect(folderAad({ userId: V.userId, folderId: v.id })).toBe(v.aad);
    expect(
      await decryptItem(await vaultKey(), { ciphertext: v.ciphertextBase64, iv: v.ivBase64 }, v.aad)
    ).toEqual({ name: v.name });
  });

  it("recovery key: base32 text, HKDF KEK, second wrapped copy", async () => {
    const v = V.recoveryKey;
    expect(formatRecoveryKey(hex(v.keyHex))).toBe(v.text);
    expect(toHex(parseRecoveryKey(v.text.toLowerCase()).buffer)).toBe(v.keyHex);
    const kek = await deriveRecoveryKek(parseRecoveryKey(v.text), V.userId);
    expect(await unwrapToHex(v.wrappedVaultKeyBase64, v.ivBase64, kek)).toBe(V.vaultKeyHex);
  });

  it("passkey PRF: fixed PRF input, HKDF KEK, wrapped copy", async () => {
    const v = V.passkeyPrf;
    expect(toHex((await vaultUnlockPrfInput()).buffer as ArrayBuffer)).toBe(v.prfInputHex);
    const kek = await derivePrfKek(hex(v.prfOutputHex), V.userId, v.credentialId);
    expect(await unwrapToHex(v.wrappedVaultKeyBase64, v.ivBase64, kek)).toBe(V.vaultKeyHex);
  });

  it("encrypted export v2 decrypts with its export password", async () => {
    const v = V.exportV2;
    expect(await decryptExport(v.file, v.exportPassword)).toEqual(JSON.parse(v.plaintextJson));
    await expect(decryptExport(v.file, `${v.exportPassword}!`)).rejects.toThrow();
  });

  it("sharing: AAD, fingerprint, and the recipient opens the share", async () => {
    const v = V.sharing;
    const ctx = {
      shareId: v.shareId,
      ownerId: v.ownerId,
      recipientId: v.recipientId,
      type: v.type,
    };
    expect(shareAad(ctx)).toBe(v.aad);
    expect(await sharingKeyFingerprint(v.recipientPublicKeySpkiBase64)).toBe(
      v.recipientFingerprint
    );

    const recipientPrivate = await crypto.subtle.importKey(
      "jwk",
      v.recipientPrivateJwk,
      { name: "ECDH", namedCurve: "P-256" },
      false,
      ["deriveBits"]
    );
    const opened = await openShare(
      {
        ciphertext: v.ciphertextBase64,
        iv: v.ivBase64,
        ephemeralPublicKey: v.ephemeralPublicKeySpkiBase64,
        wrappedKey: v.wrappedKeyBase64,
        wrapIv: v.wrapIvBase64,
      },
      recipientPrivate,
      v.recipientPublicKeySpkiBase64,
      ctx
    );
    expect(opened).toEqual(JSON.parse(v.plaintextJson));
  });
});
