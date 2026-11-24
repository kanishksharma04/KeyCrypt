import { itemHash } from "@/lib/crypto";
import {
  createVaultItemAction,
  createVaultItemsBatchAction,
  purgeVaultItemAction,
  restoreVaultItemAction,
  toggleFavoriteAction,
  trashVaultItemAction,
  updateVaultItemAction,
} from "@/server/vault-item-actions";
import {
  createFolderAction,
  deleteFolderAction,
  moveItemToFolderAction,
} from "@/server/folder-actions";
import type { VaultItemType } from "@/types/vault";
import {
  entryOf,
  patchEntry,
  withEntries,
  withFolder,
  withoutFolder,
  withoutItem,
  writeWithManifest,
} from "./vault-manifest";

// Every write that changes items or folders, each sending the next vault
// manifest with it (docs/adr/0003-vault-integrity.md). Components call these
// instead of the server actions directly.

interface SealedRow {
  id: string;
  type: VaultItemType;
  ciphertext: string;
  iv: string;
}

/** Create an item the browser just sealed. */
export function createItem(userId: string, row: SealedRow) {
  return writeWithManifest(
    userId,
    async (m) => withEntries(m, [await entryOf({ ...row, folderId: null, favorite: false }, null)]),
    (manifest) => createVaultItemAction({ ...row, manifest })
  );
}

/** Store an edited item's new ciphertext. */
export function updateItem(userId: string, row: SealedRow) {
  return writeWithManifest(
    userId,
    async (m) => {
      const hash = await itemHash(row);
      return m.items.some((e) => e.id === row.id)
        ? patchEntry(m, row.id, { hash })
        : withEntries(m, [
            { id: row.id, type: row.type, hash, folderId: null, favorite: false, deletedAt: null },
          ]);
    },
    (manifest) =>
      updateVaultItemAction({ id: row.id, ciphertext: row.ciphertext, iv: row.iv, manifest })
  );
}

/** Import: up to 50 new items in one call. */
export function saveItemsBatch(
  userId: string,
  items: (SealedRow & { favorite: boolean; folderId?: string | null })[]
) {
  return writeWithManifest(
    userId,
    async (m) =>
      withEntries(
        m,
        await Promise.all(
          items.map((i) =>
            entryOf({ ...i, folderId: i.folderId ?? null, favorite: i.favorite }, null)
          )
        )
      ),
    (manifest) => createVaultItemsBatchAction({ items, manifest })
  );
}

export function trashItem(userId: string, id: string) {
  const deletedAt = new Date().toISOString();
  return writeWithManifest(
    userId,
    (m) => patchEntry(m, id, { deletedAt }),
    (manifest) => trashVaultItemAction(id, manifest)
  );
}

export function restoreItem(userId: string, id: string) {
  return writeWithManifest(
    userId,
    (m) => patchEntry(m, id, { deletedAt: null }),
    (manifest) => restoreVaultItemAction(id, manifest)
  );
}

export function purgeItem(userId: string, id: string) {
  return writeWithManifest(
    userId,
    (m) => withoutItem(m, id),
    (manifest) => purgeVaultItemAction(id, manifest)
  );
}

export function setFavorite(userId: string, id: string, favorite: boolean) {
  return writeWithManifest(
    userId,
    (m) => patchEntry(m, id, { favorite }),
    (manifest) => toggleFavoriteAction(id, favorite, manifest)
  );
}

export function moveItemToFolder(userId: string, itemId: string, folderId: string | null) {
  return writeWithManifest(
    userId,
    (m) => patchEntry(m, itemId, { folderId }),
    (manifest) => moveItemToFolderAction({ itemId, folderId, manifest })
  );
}

export function createFolder(
  userId: string,
  folder: { id: string; nameCiphertext: string; nameIv: string }
) {
  return writeWithManifest(
    userId,
    (m) => withFolder(m, folder.id),
    (manifest) => createFolderAction({ ...folder, manifest })
  );
}

export function deleteFolder(userId: string, folderId: string) {
  return writeWithManifest(
    userId,
    (m) => withoutFolder(m, folderId),
    (manifest) => deleteFolderAction(folderId, manifest)
  );
}
