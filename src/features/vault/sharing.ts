import {
  generateItemId,
  generateSharingKeyPair,
  getVaultKey,
  openShare,
  sealShare,
  unwrapSharingPrivateKey,
  type SharingKeyPairRecord,
} from "@/lib/crypto";
import {
  createSharingKeyPairAction,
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

/** Settings → Sharing → "Turn on sharing": a key pair, its private key under the vault key. */
export async function turnOnSharing(userId: string): Promise<Result> {
  const vaultKey = getVaultKey();
  if (!vaultKey) return { ok: false, error: "Unlock your vault first." };
  const { record } = await generateSharingKeyPair(vaultKey, userId);
  const result = await createSharingKeyPairAction(record);
  return result.error ? { ok: false, error: result.error } : { ok: true };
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

/** Encrypt `item` for `recipient` (whose public key the owner has checked) and upload it. */
export async function shareItemWith(
  item: DecryptedVaultItem,
  recipient: ShareRecipient,
  ownerId: string
): Promise<Result> {
  const shareId = generateItemId();
  const sealed = await sealShare(sharedPayload(item), recipient.publicKey, {
    shareId,
    ownerId,
    recipientId: recipient.id,
    type: item.type,
  });
  const result = await shareItemAction({
    shareId,
    itemId: item.id,
    recipientId: recipient.id,
    type: item.type,
    ...sealed,
  });
  return result.error ? { ok: false, error: result.error } : { ok: true };
}

export interface OpenedShare {
  row: SharedWithMeRow;
  /** Null when the share can't be decrypted (tampered, or sent to an old key). */
  item: DecryptedVaultItem | null;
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
    rows.map(async (row) => {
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
    })
  );
}
