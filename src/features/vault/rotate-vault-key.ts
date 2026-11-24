import {
  createVerificationBlob,
  deriveKek,
  deriveRecoveryKek,
  fromBase64,
  generateRecoveryKey,
  generateVaultKey,
  parseKdfConfig,
  rewrapSharingPrivateKey,
  rewrapSigningPrivateKey,
  unwrapVaultKey,
  VaultKeyUnwrapError,
  verifyVaultKey,
  wrapVaultKey,
  itemHash,
  openManifest,
  sealManifest,
  type VaultManifest,
} from "@/lib/crypto";
import { VAULT_CHANGED_ERROR } from "@/lib/action-errors";
import { getFoldersAction } from "@/server/folder-actions";
import { getAllItemsForReEncryptionAction } from "@/server/settings-actions";
import { getSharingKeyPairAction } from "@/server/sharing-actions";
import {
  getVaultManifestAction,
  getVaultMetaAction,
  rotateVaultKeyAction,
} from "@/server/vault-actions";
import { rememberManifest } from "./vault-manifest";
import { openFolderName, sealFolderName } from "./folder-payload";
import { openItem, sealItem } from "./item-payload";

// Vault-key rotation (crypto v2), in the browser. A new random vault key
// replaces the old one: every item (Trash included), every folder name and the
// sharing private key are decrypted with the old key and encrypted again under
// the new one with the SAME AAD; the new key is wrapped under the
// master-password KEK (same salt and KDF) and under a NEW recovery key; a new
// verifier is made. Passkey-unlock wraps of the old key are deleted by the
// server. Nothing here leaves the browser except ciphertext and wraps.

export type RotationResult =
  | { ok: true; vaultKey: CryptoKey; recoveryKeyText: string }
  | { ok: false; error: string };

export const WRONG_MASTER_PASSWORD = "Incorrect master password.";

/** Rotate the vault key. Retries once if the vault changed in the meantime. */
export async function rotateVaultKey(
  masterPassword: string,
  userId: string
): Promise<RotationResult> {
  const first = await attemptRotation(masterPassword, userId);
  if (first.ok || first.error !== VAULT_CHANGED_ERROR) return first;
  return attemptRotation(masterPassword, userId);
}

async function attemptRotation(masterPassword: string, userId: string): Promise<RotationResult> {
  const meta = await getVaultMetaAction();
  if (!meta || meta.cryptoVersion !== 2 || !meta.wrappedVaultKey || !meta.wrapIv) {
    return { ok: false, error: "Lock and unlock your vault to finish its upgrade first." };
  }
  const current = { wrappedKey: meta.wrappedVaultKey, iv: meta.wrapIv };

  // The master password proves the user may rotate and gives the KEK for the new wrap.
  const kek = await deriveKek(
    masterPassword,
    fromBase64(meta.salt),
    parseKdfConfig(meta.kdf, meta.kdfParams)
  );
  let oldKey: CryptoKey;
  try {
    oldKey = await unwrapVaultKey(current, kek);
  } catch (e) {
    if (e instanceof VaultKeyUnwrapError) return { ok: false, error: WRONG_MASTER_PASSWORD };
    throw e;
  }
  const verifier = { ciphertext: meta.verificationBlob, iv: meta.verificationIv };
  if (!(await verifyVaultKey(oldKey, verifier))) return { ok: false, error: WRONG_MASTER_PASSWORD };

  const [rows, folders, keyPair] = await Promise.all([
    getAllItemsForReEncryptionAction(),
    getFoldersAction(),
    getSharingKeyPairAction(),
  ]);
  if ("error" in rows) return { ok: false, error: rows.error };
  if ("error" in folders) return { ok: false, error: folders.error };
  if (keyPair && "error" in keyPair) return { ok: false, error: keyPair.error };

  const newKey = await generateVaultKey(); // extractable: only to wrap it twice below

  let items: { id: string; ciphertext: string; iv: string }[];
  let sealedFolders: { id: string; nameCiphertext: string; nameIv: string }[];
  try {
    items = await Promise.all(
      rows.map(async (row) => {
        const { name, secret } = await openItem(oldKey, row, userId);
        const sealed = await sealItem(newKey, { id: row.id, type: row.type, name, secret }, userId);
        return { id: row.id, ...sealed };
      })
    );
    sealedFolders = await Promise.all(
      folders.map(async (row) => ({
        id: row.id,
        ...(await sealFolderName(
          newKey,
          { id: row.id, name: await openFolderName(oldKey, row, userId) },
          userId
        )),
      }))
    );
  } catch {
    // Rotating would make an unreadable entry permanently unreadable; stop instead.
    return {
      ok: false,
      error:
        "Some items or folders can't be decrypted, so the key wasn't rotated. Export what you can and contact support.",
    };
  }
  // The sharing key pair's private keys move to the new vault key; the public keys stay.
  const sharingKey = keyPair
    ? {
        ...(await rewrapSharingPrivateKey(keyPair, oldKey, newKey, userId)),
        signing:
          keyPair.signingPublicKey && keyPair.wrappedSigningKey && keyPair.signingKeyIv
            ? await rewrapSigningPrivateKey(
                {
                  signingPublicKey: keyPair.signingPublicKey,
                  wrappedSigningKey: keyPair.wrappedSigningKey,
                  signingKeyIv: keyPair.signingKeyIv,
                },
                oldKey,
                newKey,
                userId
              )
            : null,
      }
    : null;

  const wrapped = await wrapVaultKey(newKey, kek);
  const recoveryKey = generateRecoveryKey();
  const recoveryWrapped = await wrapVaultKey(
    newKey,
    await deriveRecoveryKek(recoveryKey.bytes, userId)
  );
  const vaultKey = await unwrapVaultKey(wrapped, kek); // non-extractable copy for memory
  const newVerifier = await createVerificationBlob(vaultKey);

  // The vault manifest, re-sealed under the new key with the new ciphertext
  // hashes. Built from the manifest the old key verifies, not from what the
  // server lists, so anything it withheld or changed stays visible.
  let manifest: { ciphertext: string; iv: string; expectedCounter: number } | undefined;
  let nextManifest: VaultManifest | undefined;
  const stored = await getVaultManifestAction();
  if (!("error" in stored) && stored.ciphertext && stored.iv) {
    try {
      const old = await openManifest(
        oldKey,
        { ciphertext: stored.ciphertext, iv: stored.iv, counter: stored.counter },
        userId
      );
      const hashes = new Map(
        await Promise.all(items.map(async (i) => [i.id, await itemHash(i)] as const))
      );
      nextManifest = {
        counter: old.counter + 1,
        items: old.items.map((e) => ({ ...e, hash: hashes.get(e.id) ?? e.hash })),
        folders: old.folders,
      };
      manifest = {
        ...(await sealManifest(newKey, nextManifest, userId)),
        expectedCounter: old.counter,
      };
    } catch {
      // A manifest the old key doesn't open: leave it; the vault check reports it.
    }
  }

  const result = await rotateVaultKeyAction({
    currentWrappedVaultKey: current.wrappedKey,
    currentWrapIv: current.iv,
    newWrappedVaultKey: wrapped.wrappedKey,
    newWrapIv: wrapped.iv,
    newVerificationBlob: newVerifier.ciphertext,
    newVerificationIv: newVerifier.iv,
    recoveryWrappedKey: recoveryWrapped.wrappedKey,
    recoveryIv: recoveryWrapped.iv,
    items,
    folders: sealedFolders,
    sharingKey,
    manifest,
  });
  if (result.error) return { ok: false, error: result.error };
  if (nextManifest) rememberManifest(userId, nextManifest);
  return { ok: true, vaultKey, recoveryKeyText: recoveryKey.text };
}
