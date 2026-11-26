import {
  decryptItem,
  encryptItem,
  exportRawKey,
  generateItemId,
  generateVaultKey,
  getVaultKey,
  importSharedVaultKey,
  openShare,
  sealShare,
  SHARED_VAULT_KEY_TYPE,
  sharedVaultItemAad,
  sharedVaultNameAad,
  signShare,
  unwrapSharingPrivateKey,
  unwrapSigningPrivateKey,
  verifyShareSignature,
  type ShareContext,
} from "@/lib/crypto";
import {
  addSharedVaultMemberAction,
  createSharedVaultAction,
  type SealedMemberKey,
  type SharedVaultItemRow,
  type SharedVaultSummary,
} from "@/server/shared-vault-actions";
import { getSharingKeyPairAction, type ShareRecipient } from "@/server/sharing-actions";
import type { VaultItemType } from "@/types/vault";

// Browser side of shared vaults (docs/adr/0005-shared-vaults-and-emergency-access.md).
// The shared vault key is made here, sealed for each member with their ECDH
// key (sealShare) and signed by the owner; items and the vault name are
// encrypted under it. Nothing readable leaves the browser.

export class SharedVaultKeyError extends Error {}

const keyContext = (vaultId: string, ownerId: string, memberId: string): ShareContext => ({
  shareId: vaultId,
  ownerId,
  recipientId: memberId,
  type: SHARED_VAULT_KEY_TYPE,
});

/** This user's sharing keys, opened with the vault key. Sharing must be on (with a signing key). */
async function ownKeys(userId: string) {
  const vaultKey = getVaultKey();
  if (!vaultKey) throw new SharedVaultKeyError("Unlock your vault first.");
  const pair = await getSharingKeyPairAction();
  if (
    !pair ||
    "error" in pair ||
    !pair.signingPublicKey ||
    !pair.wrappedSigningKey ||
    !pair.signingKeyIv
  ) {
    throw new SharedVaultKeyError("Turn on sharing in Settings first.");
  }
  return {
    publicKey: pair.publicKey,
    privateKey: await unwrapSharingPrivateKey(pair, vaultKey, userId),
    signingKey: await unwrapSigningPrivateKey(
      {
        signingPublicKey: pair.signingPublicKey,
        wrappedSigningKey: pair.wrappedSigningKey,
        signingKeyIv: pair.signingKeyIv,
      },
      vaultKey,
      userId
    ),
  };
}

async function sealKeyFor(
  raw: string,
  ctx: ShareContext,
  recipientPublicKey: string,
  signingKey: CryptoKey
): Promise<SealedMemberKey> {
  const sealed = await sealShare({ key: raw }, recipientPublicKey, ctx);
  return { ...sealed, signature: await signShare(sealed, ctx, signingKey) };
}

/** Create a shared vault named `name`, owned by `userId`. Returns its id. */
export async function createSharedVault(name: string, userId: string): Promise<string> {
  const keys = await ownKeys(userId);
  const vaultId = generateItemId();
  const key = await generateVaultKey(); // extractable: sealed for the owner, then dropped
  const raw = await exportRawKey(key);
  const ownerKey = await sealKeyFor(
    raw,
    keyContext(vaultId, userId, userId),
    keys.publicKey,
    keys.signingKey
  );
  const sealedName = await encryptItem(key, { name }, sharedVaultNameAad(vaultId));
  const result = await createSharedVaultAction({
    vaultId,
    nameCiphertext: sealedName.ciphertext,
    nameIv: sealedName.iv,
    ownerKey,
  });
  if (result.error) throw new SharedVaultKeyError(result.error);
  return vaultId;
}

/**
 * Open this member's copy of a vault's key: the owner's signature must check
 * out first (so the server can't hand over a key of its own), then it is
 * unwrapped with the member's sharing private key. Returns a non-extractable
 * key, and the raw bytes only when `withRaw` (an owner adding a member).
 */
export async function openSharedVaultKey(
  vault: SharedVaultSummary,
  userId: string,
  withRaw = false
): Promise<{ key: CryptoKey; raw?: string }> {
  const keys = await ownKeys(userId);
  const ctx = keyContext(vault.id, vault.ownerId, userId);
  const signed =
    !!vault.ownerSigningPublicKey &&
    (await verifyShareSignature(
      vault.myKey,
      ctx,
      vault.myKey.signature,
      vault.ownerSigningPublicKey
    ));
  if (!signed) {
    throw new SharedVaultKeyError(
      "This vault's key isn't signed by its owner, so it wasn't opened. Ask the owner to add you again."
    );
  }
  let payload: { key?: unknown };
  try {
    payload = await openShare<{ key?: unknown }>(vault.myKey, keys.privateKey, keys.publicKey, ctx);
  } catch {
    throw new SharedVaultKeyError("Your copy of this vault's key can't be opened.");
  }
  if (typeof payload?.key !== "string")
    throw new SharedVaultKeyError("Your copy of this vault's key is damaged.");
  return { key: await importSharedVaultKey(payload.key), ...(withRaw && { raw: payload.key }) };
}

/** Owner: add `recipient` (whose fingerprint they checked) as an editor or viewer. */
export async function addSharedVaultMember(
  vault: SharedVaultSummary,
  userId: string,
  recipient: ShareRecipient,
  role: "EDITOR" | "VIEWER"
): Promise<{ error?: string }> {
  const { raw } = await openSharedVaultKey(vault, userId, true);
  const keys = await ownKeys(userId);
  const sealed = await sealKeyFor(
    raw!,
    keyContext(vault.id, userId, recipient.id),
    recipient.publicKey,
    keys.signingKey
  );
  return addSharedVaultMemberAction({ vaultId: vault.id, userId: recipient.id, role, ...sealed });
}

export async function openSharedVaultName(
  key: CryptoKey,
  vault: SharedVaultSummary
): Promise<string> {
  const payload = await decryptItem<{ name?: unknown }>(
    key,
    { ciphertext: vault.nameCiphertext, iv: vault.nameIv },
    sharedVaultNameAad(vault.id)
  );
  if (typeof payload?.name !== "string") throw new Error("Malformed vault name");
  return payload.name;
}

export function sealSharedVaultItem(
  key: CryptoKey,
  vaultId: string,
  item: { id: string; type: VaultItemType; name: string; secret: unknown }
) {
  return encryptItem(
    key,
    { name: item.name, secret: item.secret },
    sharedVaultItemAad({ vaultId, itemId: item.id, type: item.type })
  );
}

export async function openSharedVaultItem(
  key: CryptoKey,
  vaultId: string,
  row: SharedVaultItemRow
): Promise<{ name: string; secret: unknown }> {
  const payload = await decryptItem<{ name?: unknown; secret?: unknown }>(
    key,
    { ciphertext: row.ciphertext, iv: row.iv },
    sharedVaultItemAad({ vaultId, itemId: row.id, type: row.type })
  );
  if (typeof payload?.name !== "string" || typeof payload.secret !== "object" || !payload.secret) {
    throw new Error("Malformed item");
  }
  return { name: payload.name, secret: payload.secret };
}
