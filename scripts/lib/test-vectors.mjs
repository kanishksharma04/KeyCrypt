import { argon2id } from "hash-wasm";

// Reference implementation of KeyCrypt's vault cryptography, for the test
// vectors in docs/test-vectors.json (see docs/security-review.md).
//
// It deliberately does NOT import anything from src/: it rebuilds each
// construction from Web Crypto and hash-wasm alone, with fixed inputs, so the
// vectors pin down the formats independently of the app's code. The app's own
// implementation is checked against these vectors in
// src/lib/crypto/__tests__/vectors.test.ts.
//
// All keys and passwords below are test values. Never use them for anything else.

const subtle = globalThis.crypto.subtle;
const enc = new TextEncoder();

const hex = (s) => Uint8Array.from(s.match(/../g), (h) => parseInt(h, 16));
const toHex = (bytes) =>
  Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
const b64 = (bytes) => Buffer.from(new Uint8Array(bytes)).toString("base64");
const range = (start, length) => Uint8Array.from({ length }, (_, i) => (start + i) & 0xff);

/** AES-256-GCM with a 128-bit tag; output is ciphertext || tag. */
async function aesGcm(keyBytes, iv, plaintext, aad) {
  const key = await subtle.importKey("raw", keyBytes, "AES-GCM", false, ["encrypt"]);
  const params = { name: "AES-GCM", iv, tagLength: 128 };
  if (aad !== undefined) params.additionalData = enc.encode(aad);
  return new Uint8Array(await subtle.encrypt(params, key, plaintext));
}

async function hkdf(ikm, salt, info, length = 32) {
  const key = await subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(
    await subtle.deriveBits(
      { name: "HKDF", hash: "SHA-256", salt: enc.encode(salt), info: enc.encode(info) },
      key,
      length * 8
    )
  );
}

function argon2(password, salt, p) {
  return argon2id({
    password,
    salt,
    iterations: p.iterations,
    parallelism: p.parallelism,
    memorySize: p.memoryKiB,
    hashLength: p.hashLength,
    outputType: "binary",
  });
}

/** RFC 4648 base32 without padding, in groups of four joined by "-". */
function recoveryKeyText(bytes) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0;
  let buffer = 0;
  let out = "";
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += alphabet[(buffer >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += alphabet[(buffer << (5 - bits)) & 31];
  return out.match(/.{1,4}/g).join("-");
}

// ─── Fixed inputs ────────────────────────────────────────────────────────────

const USER_ID = "cvectoruser00000000000001";
const VAULT_KEY = range(0x10, 32);
const ARGON2ID = { memoryKiB: 65_536, iterations: 3, parallelism: 1, hashLength: 32 };

// Throwaway P-256 keys (JWK) for the sharing vector.
const RECIPIENT_JWK = {
  kty: "EC",
  crv: "P-256",
  x: "3chKudKrK4i3Wo3QJxAklcFjOAAukWoO5Iu6onQmXqM",
  y: "-VCstvb4erAbon7OC5nBwd1l7fbXcdS5MqHKU5jLmQU",
  d: "4719pIaREX1B4oSXcB_3yeiIxua-pW5bfaqRbVEYP5c",
};
const EPHEMERAL_JWK = {
  kty: "EC",
  crv: "P-256",
  x: "ysxakCKNWQJsv8dKGfWpF4LG4W3iUzdPvh7-8L7wKPI",
  y: "9SxvEV-d10AaEQ4LLagyWzIPuzryeTGMbSZNQpoVE3Q",
  d: "cHcnJHXIfH6uQBS9EBhOwomj_2ZSpQLMG3t4pj5BA6w",
};

async function spkiOf(jwk) {
  const publicJwk = { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y };
  const key = await subtle.importKey(
    "jwk",
    publicJwk,
    { name: "ECDH", namedCurve: "P-256" },
    true,
    []
  );
  return b64(await subtle.exportKey("spki", key));
}

// The share owner's ECDSA P-256 signing key, and a signature it made over the
// sharing vector's share (shareSignatureMessage). ECDSA signatures are
// randomised, so this one was made once and is checked on every run.
const SIGNER_JWK = {
  kty: "EC",
  crv: "P-256",
  x: "t7gFYwyKol8_iRtyfEtboSDrKXGWNrrHm5wDPoENpD0",
  y: "rChQSRXzFwPu0cmVujG0IXPlllY6-E8fEIfy8nCQPvg",
  d: "EpPvMlABZa7hpXBnB3PWTFJVVagF6vFlGxxoja00l_Q",
};
const SHARE_SIGNATURE =
  "rdcapznd6tX+p/P3QzGSTug5R45E2En/cVOFJasop4NAoTehu4jV4OkD+nzRcRjfFkDl5ppzkFbWFXn2dzMS3g==";

// ─── Vectors ─────────────────────────────────────────────────────────────────

export async function computeTestVectors() {
  // 1. Master password → KEK (Argon2id) → wrapped vault key; verification blob.
  const masterPassword = "correct horse battery staple ✓ 1";
  const salt = range(0x00, 16);
  const kek = await argon2(masterPassword, salt, ARGON2ID);
  const wrapIv = range(0xa0, 12);
  const wrappedVaultKey = await aesGcm(kek, wrapIv, VAULT_KEY);
  const verificationIv = range(0xb0, 12);
  const verificationPlaintext = JSON.stringify("keycrypt:vault-key-valid:v1");
  const verificationBlob = await aesGcm(
    VAULT_KEY,
    verificationIv,
    enc.encode(verificationPlaintext)
  );

  // 2. An item: AES-256-GCM of JSON({ name, secret }) with AAD bound to its row.
  const item = {
    id: "3f2b8c1e-5d4a-4b6f-9e7d-1a2b3c4d5e6f",
    type: "LOGIN",
    name: "GitHub",
    secret: {
      username: "octocat",
      password: "hunter2-but-longer!",
      url: "https://github.com",
      notes: "",
    },
  };
  const itemIv = range(0xc0, 12);
  const itemAad = `kc:v2|${USER_ID}|${item.id}|${item.type}`;
  const itemPlaintext = JSON.stringify({ name: item.name, secret: item.secret });
  const itemCiphertext = await aesGcm(VAULT_KEY, itemIv, enc.encode(itemPlaintext), itemAad);

  // 3. A folder name.
  const folder = { id: "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d", name: "Work" };
  const folderIv = range(0xd0, 12);
  const folderAad = `kc:v2-folder|${USER_ID}|${folder.id}`;
  const folderPlaintext = JSON.stringify({ name: folder.name });
  const folderCiphertext = await aesGcm(
    VAULT_KEY,
    folderIv,
    enc.encode(folderPlaintext),
    folderAad
  );

  // 4. Recovery key → HKDF-SHA-256 KEK → second wrapped copy of the vault key.
  const recoveryKey = range(0xe0, 16);
  const recoveryKek = await hkdf(
    recoveryKey,
    "keycrypt:recovery:v1",
    `keycrypt:recovery-kek:v1|${USER_ID}`
  );
  const recoveryIv = range(0xf0, 12);
  const recoveryWrappedKey = await aesGcm(recoveryKek, recoveryIv, VAULT_KEY);

  // 5. Passkey PRF output → HKDF-SHA-256 KEK → wrapped vault key.
  const prfInput = new Uint8Array(
    await subtle.digest("SHA-256", enc.encode("keycrypt:prf-input:vault-unlock:v1"))
  );
  const prfOutput = range(0x20, 32);
  const credentialId = "Y3JlZGVudGlhbC1pZA";
  const prfKek = await hkdf(
    prfOutput,
    "keycrypt:prf:v1",
    `keycrypt:prf-kek:v1|${USER_ID}|${credentialId}`
  );
  const prfIv = range(0x30, 12);
  const prfWrappedKey = await aesGcm(prfKek, prfIv, VAULT_KEY);

  // 6. Encrypted export v2: Argon2id(export password) → AES-256-GCM of JSON(payload), no AAD.
  const exportPassword = "export password for vectors";
  const exportSalt = range(0x40, 16);
  const exportIv = range(0x50, 12);
  const exportPayload = {
    exportedAt: "2026-11-15T00:00:00.000Z",
    items: [
      {
        type: item.type,
        name: item.name,
        favorite: false,
        folder: folder.name,
        createdAt: "2026-11-01T00:00:00.000Z",
        updatedAt: "2026-11-02T00:00:00.000Z",
        secret: item.secret,
      },
    ],
  };
  const exportKey = await argon2(exportPassword, exportSalt, ARGON2ID);
  const exportPlaintext = JSON.stringify(exportPayload);
  const exportCiphertext = await aesGcm(exportKey, exportIv, enc.encode(exportPlaintext));

  // 7. Sharing: ECDH P-256 (ephemeral, recipient) → HKDF → KEK wraps a per-share item key.
  const share = {
    id: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
    ownerId: "cvectorowner0000000000001",
    recipientId: USER_ID,
    type: "SECURE_NOTE",
    payload: { name: "Door code", secret: { content: "1234" } },
  };
  const recipientSpki = await spkiOf(RECIPIENT_JWK);
  const ephemeralSpki = await spkiOf(EPHEMERAL_JWK);
  const ephemeralPrivate = await subtle.importKey(
    "jwk",
    EPHEMERAL_JWK,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    ["deriveBits"]
  );
  const recipientPublic = await subtle.importKey(
    "spki",
    Buffer.from(recipientSpki, "base64"),
    { name: "ECDH", namedCurve: "P-256" },
    false,
    []
  );
  const sharedSecret = new Uint8Array(
    await subtle.deriveBits({ name: "ECDH", public: recipientPublic }, ephemeralPrivate, 256)
  );
  const shareInfo = `keycrypt:share-kek:v1|${share.id}|${share.recipientId}|${ephemeralSpki}|${recipientSpki}`;
  const shareKek = await hkdf(sharedSecret, "keycrypt:share:v1", shareInfo);
  const shareAad = `kc:v2-share|${share.id}|${share.ownerId}|${share.recipientId}|${share.type}`;
  const shareItemKey = range(0x60, 32);
  const shareIv = range(0x70, 12);
  const shareWrapIv = range(0x80, 12);
  const sharePlaintext = JSON.stringify(share.payload);
  const shareCiphertext = await aesGcm(shareItemKey, shareIv, enc.encode(sharePlaintext), shareAad);
  const shareWrappedKey = await aesGcm(shareKek, shareWrapIv, shareItemKey, shareAad);
  // 8. Vault-key rotation: a new vault key; the item re-sealed under it with the
  //    SAME AAD; the new key wrapped under the same master-password KEK; the
  //    user's sharing private key (PKCS#8) encrypted under the old and the new key.
  const newVaultKey = range(0x90, 32);
  const rotationWrapIv = range(0xa8, 12);
  const rotationWrappedKey = await aesGcm(kek, rotationWrapIv, newVaultKey);
  const rotationItemIv = range(0xc8, 12);
  const rotationItemCiphertext = await aesGcm(
    newVaultKey,
    rotationItemIv,
    enc.encode(itemPlaintext),
    itemAad
  );
  const sharingKeyAad = `kc:v2-sharing-key|${USER_ID}`;
  const sharingPkcs8 = new Uint8Array(
    await subtle.exportKey(
      "pkcs8",
      await subtle.importKey("jwk", RECIPIENT_JWK, { name: "ECDH", namedCurve: "P-256" }, true, [
        "deriveBits",
      ])
    )
  );
  const oldSharingIv = range(0xd8, 12);
  const newSharingIv = range(0xe8, 12);
  const oldSharingCiphertext = await aesGcm(VAULT_KEY, oldSharingIv, sharingPkcs8, sharingKeyAad);
  const newSharingCiphertext = await aesGcm(newVaultKey, newSharingIv, sharingPkcs8, sharingKeyAad);

  // 9. A signed share: the owner's ECDSA P-256 (SHA-256) signature over
  //    "kc:v2-share-sig|" + AAD + "|" + hex(SHA-256(ciphertext)) + "|" + iv + "|"
  //    + wrappedKey + "|" + wrapIv + "|" + ephemeral SPKI; the signing private key
  //    stored under the vault key; and the fingerprint over both public keys.
  const signerPublicJwk = { ...SIGNER_JWK };
  delete signerPublicJwk.d;
  const signerPublic = await subtle.importKey(
    "jwk",
    signerPublicJwk,
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["verify"]
  );
  const signerSpki = b64(await subtle.exportKey("spki", signerPublic));
  const signatureMessage = [
    "kc:v2-share-sig",
    shareAad,
    toHex(await subtle.digest("SHA-256", shareCiphertext)),
    b64(shareIv),
    b64(shareWrappedKey),
    b64(shareWrapIv),
    ephemeralSpki,
  ].join("|");
  const signatureOk = await subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    signerPublic,
    Buffer.from(SHARE_SIGNATURE, "base64"),
    enc.encode(signatureMessage)
  );
  if (!signatureOk) throw new Error("SHARE_SIGNATURE doesn't verify: the share vector changed.");
  const signerPkcs8 = new Uint8Array(
    await subtle.exportKey(
      "pkcs8",
      await subtle.importKey("jwk", SIGNER_JWK, { name: "ECDSA", namedCurve: "P-256" }, true, [
        "sign",
      ])
    )
  );
  const signingKeyAad = `kc:v2-signing-key|${share.ownerId}`;
  const signingKeyIv = range(0xf8, 12);
  const wrappedSigningKey = await aesGcm(VAULT_KEY, signingKeyIv, signerPkcs8, signingKeyAad);
  const bothKeys = new Uint8Array([
    ...Buffer.from(recipientSpki, "base64"),
    ...Buffer.from(signerSpki, "base64"),
  ]);
  const fingerprintBothKeys = toHex(await subtle.digest("SHA-256", bothKeys))
    .toUpperCase()
    .match(/.{4}/g)
    .join(" ");

  // 10. Vault manifest (docs/adr/0003-vault-integrity.md): the item vector's
  //     ciphertext hash and metadata, and the folder vector's id, encrypted
  //     under the vault key with AAD "kc:v2-manifest|" + userId + "|" + counter.
  const itemHashB64 = b64(
    (await subtle.digest("SHA-256", enc.encode(`${b64(itemIv)}|${b64(itemCiphertext)}`))).slice(
      0,
      16
    )
  );
  const manifestCounter = 3;
  const manifestPlaintext = JSON.stringify([
    1,
    manifestCounter,
    [[item.id, item.type, itemHashB64, folder.id, 1, null]],
    [folder.id],
  ]);
  const manifestAad = `kc:v2-manifest|${USER_ID}|${manifestCounter}`;
  const manifestIv = range(0xb8, 12);
  const manifestCiphertext = await aesGcm(
    VAULT_KEY,
    manifestIv,
    enc.encode(manifestPlaintext),
    manifestAad
  );

  const fingerprint = toHex(await subtle.digest("SHA-256", Buffer.from(recipientSpki, "base64")))
    .toUpperCase()
    .match(/.{4}/g)
    .join(" ");

  return {
    description:
      "KeyCrypt crypto v2 test vectors. Generated by scripts/generate-test-vectors.mjs from fixed inputs; " +
      "every key, password and IV here is a test value. Encodings: hex for raw bytes, standard base64 " +
      "(with padding) for anything KeyCrypt stores, UTF-8 for strings. AES-GCM outputs are ciphertext || 16-byte tag.",
    userId: USER_ID,
    vaultKeyHex: toHex(VAULT_KEY),
    masterPasswordKek: {
      masterPassword,
      kdf: "argon2id",
      kdfParams: ARGON2ID,
      saltHex: toHex(salt),
      saltBase64: b64(salt),
      kekHex: toHex(kek),
      wrapIvBase64: b64(wrapIv),
      wrappedVaultKeyBase64: b64(wrappedVaultKey),
    },
    verificationBlob: {
      plaintextJson: verificationPlaintext,
      ivBase64: b64(verificationIv),
      ciphertextBase64: b64(verificationBlob),
    },
    item: {
      ...item,
      aad: itemAad,
      plaintextJson: itemPlaintext,
      ivBase64: b64(itemIv),
      ciphertextBase64: b64(itemCiphertext),
    },
    folder: {
      ...folder,
      aad: folderAad,
      plaintextJson: folderPlaintext,
      ivBase64: b64(folderIv),
      ciphertextBase64: b64(folderCiphertext),
    },
    recoveryKey: {
      keyHex: toHex(recoveryKey),
      text: recoveryKeyText(recoveryKey),
      hkdfSalt: "keycrypt:recovery:v1",
      hkdfInfo: `keycrypt:recovery-kek:v1|${USER_ID}`,
      kekHex: toHex(recoveryKek),
      ivBase64: b64(recoveryIv),
      wrappedVaultKeyBase64: b64(recoveryWrappedKey),
    },
    passkeyPrf: {
      prfInputHex: toHex(prfInput),
      prfOutputHex: toHex(prfOutput),
      credentialId,
      hkdfSalt: "keycrypt:prf:v1",
      hkdfInfo: `keycrypt:prf-kek:v1|${USER_ID}|${credentialId}`,
      kekHex: toHex(prfKek),
      ivBase64: b64(prfIv),
      wrappedVaultKeyBase64: b64(prfWrappedKey),
    },
    exportV2: {
      exportPassword,
      keyHex: toHex(exportKey),
      plaintextJson: exportPlaintext,
      file: {
        format: "keycrypt-export",
        version: 2,
        kdf: { name: "argon2id", memoryKiB: 65_536, iterations: 3, parallelism: 1 },
        salt: b64(exportSalt),
        iv: b64(exportIv),
        ciphertext: b64(exportCiphertext),
      },
    },
    sharing: {
      shareId: share.id,
      ownerId: share.ownerId,
      recipientId: share.recipientId,
      type: share.type,
      plaintextJson: sharePlaintext,
      recipientPrivateJwk: RECIPIENT_JWK,
      recipientPublicKeySpkiBase64: recipientSpki,
      recipientFingerprint: fingerprint,
      ephemeralPrivateJwk: EPHEMERAL_JWK,
      ephemeralPublicKeySpkiBase64: ephemeralSpki,
      sharedSecretHex: toHex(sharedSecret),
      hkdfSalt: "keycrypt:share:v1",
      hkdfInfo: shareInfo,
      kekHex: toHex(shareKek),
      aad: shareAad,
      itemKeyHex: toHex(shareItemKey),
      ivBase64: b64(shareIv),
      ciphertextBase64: b64(shareCiphertext),
      wrapIvBase64: b64(shareWrapIv),
      wrappedKeyBase64: b64(shareWrappedKey),
    },
    rotation: {
      newVaultKeyHex: toHex(newVaultKey),
      masterPasswordWrap: {
        kekHex: toHex(kek),
        wrapIvBase64: b64(rotationWrapIv),
        wrappedVaultKeyBase64: b64(rotationWrappedKey),
      },
      item: {
        aad: itemAad,
        plaintextJson: itemPlaintext,
        ivBase64: b64(rotationItemIv),
        ciphertextBase64: b64(rotationItemCiphertext),
      },
      sharingPrivateKey: {
        aad: sharingKeyAad,
        publicKeySpkiBase64: recipientSpki,
        pkcs8Base64: b64(sharingPkcs8),
        oldIvBase64: b64(oldSharingIv),
        oldCiphertextBase64: b64(oldSharingCiphertext),
        newIvBase64: b64(newSharingIv),
        newCiphertextBase64: b64(newSharingCiphertext),
      },
    },
    shareSignature: {
      signerPrivateJwk: SIGNER_JWK,
      signerPublicKeySpkiBase64: signerSpki,
      messageUtf8: signatureMessage,
      signatureBase64: SHARE_SIGNATURE,
      signingKeyAad,
      signingKeyIvBase64: b64(signingKeyIv),
      wrappedSigningKeyBase64: b64(wrappedSigningKey),
      fingerprintBothKeysNote:
        "SHA-256 of the sharing vector's recipient SPKI followed by this signer SPKI, as for a user with both keys",
      fingerprintBothKeys,
    },
    manifest: {
      itemHashInput: 'iv (base64) + "|" + ciphertext (base64) of the item vector',
      itemHashBase64: itemHashB64,
      counter: manifestCounter,
      aad: manifestAad,
      plaintextJson: manifestPlaintext,
      ivBase64: b64(manifestIv),
      ciphertextBase64: b64(manifestCiphertext),
    },
  };
}

export { hex };
