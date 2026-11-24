import {
  generateItemId,
  generateSharingKeyPair,
  generateSigningKeyPair,
  getVaultKey,
  openShare,
  sealShare,
  sharingKeyFingerprint,
  signShare,
  unwrapSharingPrivateKey,
  unwrapSigningPrivateKey,
  verifyShareSignature,
  type SharingKeyPairRecord,
} from "@/lib/crypto";
import {
  addSigningKeyAction,
  createSharingKeyPairAction,
  getSharingKeyPairAction,
  shareItemAction,
  type ShareRecipient,
  type SharedWithMeRow,
} from "@/server/sharing-actions";
import type { DecryptedVaultItem } from "@/types/vault";
import { toDecryptedItem } from "./use-decrypted-items";

// Browser side of read-only sharing (crypto in src/lib/crypto/sharing.ts).
// Shared items are decrypted only here; the server stores ciphertext and
// public keys. A share is a snapshot: edits to the item afterwards are not
// sent until the owner shares it again.

type Result = { ok: true } | { ok: false; error: string };

/**
 * Settings → Sharing → "Turn on sharing": an encryption key pair and a signing
 * key pair, their private keys under the vault key.
 */
export async function turnOnSharing(userId: string): Promise<Result> {
  const vaultKey = getVaultKey();
  if (!vaultKey) return { ok: false, error: "Unlock your vault first." };
  const { record } = await generateSharingKeyPair(vaultKey, userId);
  const { record: signing } = await generateSigningKeyPair(vaultKey, userId);
  const result = await createSharingKeyPairAction({ ...record, ...signing });
  return result.error ? { ok: false, error: result.error } : { ok: true };
}

/**
 * Key pairs made before signed shares have no signing key: add one (run after
 * each unlock; does nothing when sharing is off or the key exists).
 */
export async function ensureSigningKey(userId: string): Promise<"added" | "present" | "off"> {
  const vaultKey = getVaultKey();
  const keyPair = await getSharingKeyPairAction();
  if (!vaultKey || !keyPair || "error" in keyPair) return "off";
  if (keyPair.signingPublicKey) return "present";
  const { record } = await generateSigningKeyPair(vaultKey, userId);
  const result = await addSigningKeyAction(record);
  return result.error ? "present" : "added";
}

/**
 * What the recipient gets: the item's name and secret, minus its password
 * history (earlier passwords are the owner's business, not the recipient's).
 */
export function sharedPayload(item: DecryptedVaultItem): { name: string; secret: unknown } {
  if (item.type === "LOGIN") {
    const secret: Partial<typeof item.secret> = { ...item.secret };
    delete secret.passwordHistory;
    return { name: item.name, secret };
  }
  return { name: item.name, secret: item.secret };
}

export const SHARING_OFF_ERROR = "Turn on sharing in Settings before sharing items.";

/**
 * Encrypt `item` for `recipient` (whose fingerprint the owner has checked),
 * sign it with the owner's signing key, and upload it.
 */
export async function shareItemWith(
  item: DecryptedVaultItem,
  recipient: ShareRecipient,
  ownerId: string
): Promise<Result> {
  const vaultKey = getVaultKey();
  if (!vaultKey) return { ok: false, error: "Unlock your vault first." };
  if ((await ensureSigningKey(ownerId)) === "off") return { ok: false, error: SHARING_OFF_ERROR };
  const own = await getSharingKeyPairAction();
  if (!own || "error" in own || !own.wrappedSigningKey || !own.signingKeyIv) {
    return { ok: false, error: SHARING_OFF_ERROR };
  }
  const signingKey = await unwrapSigningPrivateKey(
    {
      signingPublicKey: own.signingPublicKey ?? "",
      wrappedSigningKey: own.wrappedSigningKey,
      signingKeyIv: own.signingKeyIv,
    },
    vaultKey,
    ownerId
  );

  const shareId = generateItemId();
  const ctx = { shareId, ownerId, recipientId: recipient.id, type: item.type };
  const sealed = await sealShare(sharedPayload(item), recipient.publicKey, ctx);
  const result = await shareItemAction({
    shareId,
    itemId: item.id,
    recipientId: recipient.id,
    type: item.type,
    ...sealed,
    signature: await signShare(sealed, ctx, signingKey),
  });
  return result.error ? { ok: false, error: result.error } : { ok: true };
}

/**
 * Who sent a share, as far as the recipient's browser can tell:
 * - "verified": signed by the owner's signing key (fingerprint shown to compare);
 * - "unsigned": no signature (shared before signed shares, or stripped by the server);
 * - "invalid": a signature that doesn't match (changed or made up by someone else).
 */
export type SenderCheck =
  | { status: "verified"; fingerprint: string }
  | { status: "unsigned" | "invalid" };

export interface OpenedShare {
  row: SharedWithMeRow;
  /** Null when the share can't be decrypted (tampered, or sent to an old key). */
  item: DecryptedVaultItem | null;
  sender: SenderCheck;
}

/** Check the owner's signature on a share sent to `recipientId`. */
export async function checkSender(row: SharedWithMeRow, recipientId: string): Promise<SenderCheck> {
  if (!row.signature) return { status: "unsigned" };
  if (!row.ownerSigningPublicKey || !row.ownerPublicKey) return { status: "invalid" };
  const ok = await verifyShareSignature(
    row,
    { shareId: row.id, ownerId: row.ownerId, recipientId, type: row.type },
    row.signature,
    row.ownerSigningPublicKey
  );
  if (!ok) return { status: "invalid" };
  return {
    status: "verified",
    fingerprint: await sharingKeyFingerprint(row.ownerPublicKey, row.ownerSigningPublicKey),
  };
}

/** Decrypt the items shared with `userId`, with their private key (unwrapped with the vault key). */
export async function openSharedItems(
  rows: SharedWithMeRow[],
  keyPair: SharingKeyPairRecord,
  userId: string
): Promise<OpenedShare[]> {
  const vaultKey = getVaultKey();
  if (!vaultKey) throw new Error("The vault is locked.");
  const privateKey = await unwrapSharingPrivateKey(keyPair, vaultKey, userId);

  return Promise.all(
    rows.map(async (row) => ({ ...(await openOne(row)), sender: await checkSender(row, userId) }))
  );

  async function openOne(row: SharedWithMeRow): Promise<Omit<OpenedShare, "sender">> {
    try {
      const envelope = await openShare<{ name?: unknown; secret?: unknown }>(
        row,
        privateKey,
        keyPair.publicKey,
        { shareId: row.id, ownerId: row.ownerId, recipientId: userId, type: row.type }
      );
      if (typeof envelope?.name !== "string" || typeof envelope.secret !== "object") {
        return { row, item: null };
      }
      const item = toDecryptedItem(
        {
          id: row.id,
          type: row.type,
          name: null,
          ciphertext: row.ciphertext,
          iv: row.iv,
          favorite: false,
          folderId: null,
          createdAt: row.createdAt,
          updatedAt: row.createdAt,
        },
        envelope.name,
        envelope.secret
      );
      return { row, item };
    } catch {
      return { row, item: null };
    }
  }
}
