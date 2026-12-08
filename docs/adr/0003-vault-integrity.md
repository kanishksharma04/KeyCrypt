# ADR 0003: Detect rollback and withheld items (vault manifest)

- **Status:** Accepted
- **Date:** 2026-11-24
- **Decided by:** the maintainer
- **Scope:** `src/lib/crypto/manifest.ts`, `src/features/vault/vault-manifest.ts`,
  `src/server/manifest.ts`, every action that writes items or folders, the extension's save
  endpoint, and `VaultMeta.manifest*`

## Context

The threat model ("Future work") listed a gap: a malicious or compromised server can't read the
vault, but it can lie about what is in it. With crypto v2 each item is bound to its own row (AAD
`kc:v2|user|item|type`), so the server can't move or swap ciphertexts, yet it can still:

- **withhold** an item (or a folder), so it silently disappears;
- **roll an item back** to an older ciphertext of the same row (an old password comes back);
- **change metadata** it stores in plain text: favourite, folder, Trash state;
- **roll back the whole vault** to an earlier consistent state.

The plan (point 30) proposed a per-item version counter inside the item AAD
(`kc:v3|user|item|type|version`) plus a MACed list of items, versions and metadata.

## Options

### (a) Version in the AAD, plus a manifest (as planned)

Every save bumps a version stored in a new column and bound into the AAD; the manifest records the
expected version of each item.

- **For:** an item's ciphertext names its own version.
- **Against:** a second AAD format alongside v2, a migration path for every item ("v3 on next
  save"), and changes to every place that seals an item: the seven item dialogs, import, the
  browser extension and key rotation. The version in the AAD adds nothing on its own: a rolled-back
  row carries its old version too, and only the manifest says which version to expect.

### (b) A manifest that pins each item's exact ciphertext (chosen)

The manifest records, for every item, a hash of the exact stored IV and ciphertext, with its type,
folder, favourite flag and Trash time, plus the folder ids. Any older ciphertext of the row has a
different hash.

- **For:** detects the same attacks as (a) with no change to the item format, so items, import,
  export, sharing and the extension's decryption are untouched. Fewer code paths for auditors.
- **Against:** the manifest is larger (16 bytes of hash per item instead of a small integer), and
  checking it means hashing every row the page shows (cheap: SHA-256 of a few KB per item).

### (c) HMAC under an HKDF subkey of the vault key

The plan said "MACed with an HKDF subkey of the vault key". The vault key is a non-extractable
AES-GCM `CryptoKey`, so HKDF can't be applied to it without unwrapping a second copy at every
unlock path (master password, passkey PRF, recovery key, offline copy, extension). Instead the
manifest is **encrypted with AES-GCM under the vault key** with its own AAD prefix
(`kc:v2-manifest|user|counter`). The GCM tag authenticates it exactly as a MAC would, the prefix
keeps it apart from items, folders and the verifier, and the encryption hides nothing the server
doesn't already see.

## Decision

**(b) with (c)**, chosen by the maintainer on 24 November 2026.

```
manifest   = JSON([1, counter, items, folders])
items      = [[id, type, hash, folderId | null, favorite 0|1, deletedAt | null], ...]  sorted by id
hash       = base64(SHA-256(iv + "|" + ciphertext)[0..16])
folders    = [folderId, ...] sorted
stored     = AES-GCM(vaultKey, fresh iv, manifest, AAD = "kc:v2-manifest|" + userId + "|" + counter)
VaultMeta  : manifestCiphertext, manifestIv, manifestCounter (plain text)
```

- **Every write sends the next manifest.** Creating, editing, trashing, restoring, purging,
  favouriting and moving items, creating and deleting folders, imports, the extension's saves and
  key rotation all send `{ ciphertext, iv, expectedCounter }`. The server applies the change and
  the manifest in one Serializable transaction, only if `manifestCounter` still equals
  `expectedCounter`, and then increments it. Otherwise it answers `VAULT_CHANGED_ERROR`, and the
  browser reloads the manifest, applies its change again and retries once.
- **Every load checks it.** The vault list compares the manifest's live items and folders with the
  rows it shows; the Trash page compares the trashed ones. Missing, unexpected and changed items
  (content, folder, favourite, Trash state) and missing or unexpected folders are shown in a
  warning banner. Items the manifest shows in Trash for more than 30 days may be missing: the daily
  purge deletes them without a manifest update.
- **Whole-vault rollback.** The browser keeps the highest manifest counter it has seen per user
  (`localStorage`, not secret) and warns when the server serves a lower one, or no manifest after
  it has seen one.
- **Trust on first use.** Vaults from before this change have no manifest. The first load after
  unlocking builds one from what the server serves and stores it. Anything the server changed
  before that moment isn't detected.

## Consequences

- New columns `VaultMeta.manifestCiphertext`, `manifestIv`, `manifestCounter` (migration
  `20261124100000_vault_manifest`). No change to items, folders or shares.
- The crypto core grows by `manifest.ts` (seal, open, canonical encoding, item hash). The size
  budget (point 26) rises from **1,785 to 1,950 code lines**: the core is at about 1,840 with this
  change, and the remaining headroom keeps the next change honest. Comparing manifests is plain
  logic and lives outside the core (`src/features/vault/vault-manifest.ts`).
- Server actions accept larger bodies (`serverActions.bodySizeLimit`, 8 MB) because every write
  carries the manifest (about 100 bytes per item; a full 5,000-item vault is under 1 MB) and key
  rotation sends every item.
- **Not covered:** the server can still withhold the whole response (the page fails to load), serve
  a stale vault to a device that has never seen a newer counter (a new browser), and change
  plain-text timestamps (`createdAt`, `updatedAt`), which the manifest doesn't record. Shares and the
  activity log aren't in the manifest. The browser extension sends manifest updates with its saves
  and, since 0.5.0, checks the logins and authenticator keys it reads against the manifest
  (`extension/src/integrity.ts`); folders and favourites aren't served to it, and it remembers the
  counter only while its background worker runs.
- Writes made by a client that doesn't send a manifest (an old open tab from before this change)
  are accepted but leave the manifest stale; the next check reports them as unexpected or changed.
