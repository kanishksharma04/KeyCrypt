# ADR 0005: Shared vaults for families, and emergency access

- **Status:** Accepted (shared vaults: built; emergency access: designed, not built)
- **Date:** 2026-11-26
- **Decided by:** the maintainer
- **Follows:** [ADR 0002](0002-product-direction.md) (families are part of the direction)
- **Scope:** `src/server/shared-vault-actions.ts`, `src/features/vault/shared-vaults.ts`,
  `src/app/vault/(app)/families/`, `src/lib/crypto/aad.ts`, `src/lib/crypto/key-wrapping.ts`,
  `SharedVault`, `SharedVaultMember`, `SharedVaultItem`

## Context

Families and small groups need a few passwords in common (the router, streaming, the bank) that
every member can see and some can change. Read-only sharing (one item, one recipient, a snapshot)
doesn't fit: edits don't reach anyone. KeyCrypt already gives every user who turns sharing on an
ECDH P-256 key pair and an ECDSA signing key, with fingerprints to compare out of band.

## Decision: shared vaults

A **shared vault** has its own random AES-256-GCM key, separate from every member's personal
vault key.

```
shared vault key   = random 256-bit key, made in the owner's browser
for each member:   sealShare({ key }, member's ECDH public key,
                              ctx = { shareId: vaultId, ownerId: owner, recipientId: member,
                                      type: "SHARED_VAULT_KEY" })
                   + signShare(…) with the owner's signing key
vault name         = AES-GCM(vault key, iv, { name }, AAD "kc:v2-svault-name|<vaultId>")
each item          = AES-GCM(vault key, iv, { name, secret },
                             AAD "kc:v2-svault-item|<vaultId>|<itemId>|<type>")
```

- **Key delivery reuses signed shares** (`sealShare`/`signShare`): an ephemeral ECDH exchange and
  HKDF wrap the payload for one member, bound to the vault and member by the share AAD. The type
  `SHARED_VAULT_KEY` keeps these apart from item shares (an item type can't be that string). The
  member's browser verifies the owner's signature before using the key, so a server can't slip a
  member a key of its own (which would let it read what the member writes). Members compare the
  owner's fingerprint out of band, as with shares.
- **Roles, enforced by the server:** **owner** (one, the creator): items, members, roles, delete
  the vault; **editor**: add, change and delete items; **viewer**: read. Members must have sharing
  turned on (they need an ECDH key). The owner adds people by email, as when sharing an item.
- **Membership is checked on every query** (`vaultId` and the session user's membership row);
  non-members get "not found". Every change is in the acting user's activity log.
- Items are full KeyCrypt items (any type), decrypted only in members' browsers. The UI creates
  logins and secure notes in a shared vault, and copies existing items in.

### Consequences and limits

- **Removing a member doesn't rotate the shared vault's key.** The server stops serving them the
  vault, but someone who kept the key and later gets ciphertext from a malicious server could read
  it. To cut off a member completely, create a new shared vault and move the items. (Bitwarden
  organisations behave the same.) A re-key on removal is future work.
- Shared vaults aren't in the personal **vault manifest** ([ADR 0003](0003-vault-integrity.md)),
  so withheld or rolled-back shared items aren't detected yet.
- Deleting the owner's account deletes the vault; other members lose access. Ownership transfer is
  future work.
- Rotating a member's personal vault key doesn't touch shared vaults: their sharing private key
  is re-encrypted, and the same key pair still opens the shared vault key.
- New crypto in the core is limited to two AAD helpers and raw-key import/export, within the
  budget set by [ADR 0004](0004-encrypted-imports.md).

## Design: emergency access (not built yet)

A **trusted contact** can get into someone's vault if they can't, after a waiting period the
owner sets, unless the owner says no.

1. **Grant.** The owner picks a contact who has sharing on, compares fingerprints, and sets a
   waiting period (1–30 days). The owner's browser seals the owner's **vault key** for the
   contact (`sealShare`, type `EMERGENCY_ACCESS`, AAD bound to grant id, owner and contact) and
   signs it. The server stores the sealed copy but **doesn't release it**.
2. **Request.** The contact asks for access. The server records the time and emails the owner
   (and shows it in the owner's Settings and activity).
3. **Deny or wait.** The owner can deny or revoke at any time; that deletes the sealed copy. If
   the waiting period passes without a denial, the server starts serving the sealed copy to the
   contact.
4. **Access.** The contact's browser verifies the owner's signature, unwraps the vault key with
   its sharing private key, and opens the owner's vault **read-only** (items, folders), with the
   owner's AAD. Takeover (setting a new master password) is a separate, later option.

- **Security:** the server can't read the vault at any step. A malicious server could release the
  sealed copy early, so the grant is only as strong as the server's honesty about the waiting
  period: owners must choose contacts they would trust with the vault outright. The owner's key
  rotation (Settings) invalidates every grant, which must then be renewed.
- **To build it:** a `EmergencyAccessGrant` table (owner, contact, wait, sealed copy, signature,
  requestedAt, deniedAt), actions for grant, request, deny, revoke and fetch (time-gated), owner
  notification emails, rotation re-seals or drops grants, and a read-only viewer. Estimated as a
  separate point.
