# ADR 0005: Shared vaults for families, and emergency access

- **Status:** Accepted. Shared vaults: built. Emergency access and re-keying a shared vault on
  member removal: final design below, **ready to build after the audit report** (crypto feature
  freeze, [ADR 0002 addendum](0002-product-direction.md#addendum-2026-12-07-crypto-feature-freeze-until-the-audit))
- **Date:** 2026-11-26; final design for emergency access and re-keying 2026-12-10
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
  organisations behave the same.) Re-keying on removal is designed in
  [Part B](#part-b-re-keying-a-shared-vault-when-a-member-leaves).
- Shared vaults aren't in the personal **vault manifest** ([ADR 0003](0003-vault-integrity.md)),
  so withheld or rolled-back shared items aren't detected yet.
- Deleting the owner's account deletes the vault; other members lose access. Ownership transfer is
  future work.
- Rotating a member's personal vault key doesn't touch shared vaults: their sharing private key
  is re-encrypted, and the same key pair still opens the shared vault key.
- New crypto in the core is limited to two AAD helpers and raw-key import/export, within the
  budget set by [ADR 0004](0004-encrypted-imports.md).

## Final design: emergency access and re-keying (ready to build after the audit report)

This replaces the earlier sketch of emergency access (2026-11-26) and designs the re-key that was
left as future work. Both are built **only after the independent audit report**: they add AAD
labels and a share type to `src/lib/crypto`, which the crypto feature freeze rules out until then.

### Building blocks (all exist today)

| Primitive                                        | Where                          | Used for                                                                                                                                      |
| ------------------------------------------------ | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `sealShare` / `openShare`                        | `src/lib/crypto/sharing.ts`    | Sealing a key for one user: ephemeral ECDH P-256 → HKDF-SHA-256 → AES-256-GCM, AAD `kc:v2-share\|<shareId>\|<ownerId>\|<recipientId>\|<type>` |
| `signShare` / `verifyShareSignature`             | `src/lib/crypto/sharing.ts`    | ECDSA P-256 over `shareSignatureMessage()` (the share AAD, SHA-256 of the ciphertext, both IVs, the wrapped key, the ephemeral key)           |
| `sharingKeyFingerprint`                          | `src/lib/crypto/sharing.ts`    | The fingerprint people compare out of band; covers the ECDH and the signing public key                                                        |
| `encryptItem` / `decryptItem` with an AAD string | `src/lib/crypto/encryption.ts` | AES-256-GCM under the user's personal vault key, for the "pins" below                                                                         |
| `exportRawKey` / `importRawKey`                  | `src/lib/crypto`               | Raw 32-byte AES keys inside sealed payloads                                                                                                   |
| Vault-key rotation                               | `rotateVaultKeyAction`         | Cutting off a contact after access (Part A)                                                                                                   |

New in the core: one share type constant (`EMERGENCY_ACCESS`) and three AAD helpers (table at the
end). No new algorithm, key type or KDF. Estimated at 25–35 code lines, within the 39 lines the
budget has left at v0.5.1; if the audit's fixes use that room first, this ADR is the reason for
raising the budget.

### Part A: Emergency access

A **contact** can read an **owner's** personal vault if the owner can't, after a waiting period
the owner sets, unless the owner denies the request in time. Read-only; taking the vault over
(setting a new master password) isn't part of this design.

#### Preconditions

- Both have sharing turned on (an ECDH and a signing key pair) and have compared each other's
  fingerprints out of band.
- The server can send email (`SMTP_*` set). Without it, the owner might never hear of a request,
  so the actions refuse with "Emergency access needs email to be configured on this server."
- Creating a grant needs the owner's **master password** (for a short-lived extractable copy of
  the vault key, as passkey-unlock enrolment does) and `requireRecentReauth`.
- At most 5 grants per owner; waiting period a whole number of days from 1 to 30.

#### Data model

`EmergencyAccessGrant`:

| Column                                                                                           | Content                                                   |
| ------------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| `id`                                                                                             | UUID made in the owner's browser (bound into the AAD)     |
| `ownerId`, `contactId`                                                                           | the two users (cascade on delete of either)               |
| `waitDays`                                                                                       | 1–30                                                      |
| `ciphertext`, `iv`, `ephemeralPublicKey`, `wrappedKey`, `wrapIv`                                 | the sealed vault key (`sealShare` output)                 |
| `signature`                                                                                      | the owner's `signShare` signature                         |
| `contactPinCiphertext`, `contactPinIv`                                                           | written by the contact on acceptance (below); null before |
| `status`                                                                                         | `INVITED`, `ACCEPTED`, `REQUESTED`, `RELEASED`            |
| `createdAt`, `acceptedAt`, `requestedAt`, `approvedAt`, `deniedAt`, `releasedAt`, `lastAccessAt` | timestamps (plain text)                                   |

A unique index on `(ownerId, contactId)`.

#### Protocol

1. **Grant (owner's browser).** Unwrap an extractable vault key with the master password, then:

   ```
   payload   = { "v": 1, "vaultKey": base64(raw 32-byte vault key) }
   ctx       = { shareId: grantId, ownerId, recipientId: contactId, type: "EMERGENCY_ACCESS" }
   sealed    = sealShare(payload, contact's ECDH public key, ctx)
   signature = signShare(sealed, ctx, owner's signing private key)
   ```

   The raw copy is zeroed right after. The owner first compares the contact's fingerprint
   (`sharingKeyFingerprint(ecdh, signing)`) on screen. `createEmergencyGrantAction` stores the row
   as `INVITED`.

2. **Accept (contact's browser).** The contact compares the owner's fingerprint, then pins it:

   ```
   pin = encryptItem(contact's vault key, { "ownerFingerprint": fp, "grantId": grantId },
                     AAD "kc:v2-ea-pin|" + contactId + "|" + grantId)
   ```

   `acceptEmergencyGrantAction` stores the pin and sets `ACCEPTED`. The pin lets the contact check,
   years later and on a new device, that the key the server presents as the owner's is the one
   they compared, without having to compare again.

3. **Request (contact).** `requestEmergencyAccessAction` sets `REQUESTED` and `requestedAt`, writes
   `vault.emergency.requested` to **both** users' activity logs, and emails the owner at once, again
   24 hours before release, and at release. The owner's Settings shows a banner with **Deny** and
   **Approve now**.

4. **Deny, approve or wait (owner).** **Deny** sets `deniedAt`, returns the grant to `ACCEPTED`,
   and the contact may request again after 7 days. **Approve now** sets `approvedAt`. **Revoke**
   (any time, any state) deletes the row and the sealed copy.

5. **Release (server).** `getEmergencyAccessAction` returns the sealed copy and signature only when
   `status = REQUESTED` and (`approvedAt` is set or `now ≥ requestedAt + waitDays`, by the database
   clock), and then sets `RELEASED` and `releasedAt`. Before that it answers "not yet" with the
   release time, and never the ciphertext.

6. **Open (contact's browser).**
   1. Decrypt the pin; check `grantId` matches and that `sharingKeyFingerprint` of the owner keys
      the server now serves equals the pinned one. Stop on a mismatch.
   2. `verifyShareSignature` with the owner's signing key; stop if it fails.
   3. `openShare` with the contact's private key and `ctx`; read `vaultKey`, `importRawKey` it as
      **non-extractable**.
   4. Check the key against the owner's verification blob (`VaultMeta.verificationBlob`), so a stale
      grant (from before a rotation) or a wrong key fails with a clear message.
   5. `getEmergencyVaultAction` serves the owner's item and folder rows and manifest (read only;
      `lastAccessAt` and `vault.emergency.accessed` in both logs). The browser decrypts with the
      owner's AAD (`kc:v2|<ownerId>|<itemId>|<type>`, `kc:v2-folder|<ownerId>|<folderId>`) and checks
      the manifest (`kc:v2-manifest|<ownerId>|<counter>`,
      [ADR 0003](0003-vault-integrity.md)), so withheld or changed items are shown as such.
   6. The key lives in memory only, in a separate store from the contact's own vault key, and is
      dropped when the contact locks, signs out or leaves the page.

7. **After access.** Revoking stops the server serving rows, but the contact may have kept the vault
   key. The owner's Settings says so and offers **rotate the vault key**, which re-encrypts
   everything under a new key and deletes every grant (`rotateVaultKeyAction` also deletes
   `EmergencyAccessGrant` rows, as it deletes passkey-unlock wraps). Grants are not re-sealed
   automatically after any rotation: the owner grants again and compares fingerprints again,
   because a rotation often follows a suspected compromise.

#### What the contact can do with the vault key

Everything the vault key opens, not just the items: folder names, the manifest, and the owner's
**sharing and signing private keys** (`kc:v2-sharing-key|ownerId`, `kc:v2-signing-key|ownerId`). So
a contact who has used emergency access could read shares sent to the owner and sign as the owner.
The UI says this when the grant is made ("they'll be able to read everything in your vault, and
act as you when sharing"). The read-only viewer never unwraps those keys, but a contact who
modified their browser could. On return, the owner rotates the vault key; replacing the sharing
and signing key pairs (and telling the people they share with to compare the new fingerprint) is
a follow-up this design requires before emergency access ships.

#### What the server sees

Who trusts whom (owner, contact), the waiting period, every timestamp in the row, when the
contact opens the vault, and opaque ciphertext. Never the vault key, items or fingerprints in
clear (the pin is encrypted).

#### Failure cases

| Case                                                                     | Outcome                                                                                                                                                                    |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Malicious server releases early, or never tells the owner                | **Not prevented**: the waiting period is enforced by the server. Owners must pick contacts they would trust with the vault outright. Stated in the UI and the threat model |
| Server substitutes its own public key for the contact at grant time      | The owner compares the contact's fingerprint before sealing. If they skip it, the server can read the vault                                                                |
| Server substitutes the owner's keys at access time                       | The pin check (step 6.1) fails; the contact sees "This isn't the key you confirmed for <owner>"                                                                            |
| Server swaps the sealed copy between grants or users, or changes it      | The share AAD (grant id, owner, contact, type) and the signature fail                                                                                                      |
| Server replays a grant from before a rotation                            | The verification-blob check fails ("This access was granted with an old key")                                                                                              |
| Server withholds or changes items while the contact reads                | The manifest check shows them, as it does for the owner                                                                                                                    |
| Owner deletes the account                                                | The grant is deleted with it (cascade); nothing left to release                                                                                                            |
| Contact deletes the account or turns into a stranger                     | The grant is deleted with the contact (cascade); the owner is emailed                                                                                                      |
| Owner changes the master password                                        | The vault key is unchanged, so grants stay valid                                                                                                                           |
| Owner and contact are the same person, or the contact has no sharing key | Refused by the action                                                                                                                                                      |
| Email fails                                                              | The request still shows in the owner's Settings and activity; the release time doesn't move                                                                                |

### Part B: Re-keying a shared vault when a member leaves

Today, removing a member (or a member leaving) only deletes their copy of the key. After this
change, every removal **replaces the shared vault key**, so anything written after the member left
is unreadable to them even if they kept the old key.

#### Data model

- `SharedVault.keyEpoch Int @default(0)`: the key generation; goes up by one on each re-key.
- `SharedVault.rekeyNeededAt DateTime?`: set when a member leaves on their own (the owner's browser
  has to do the re-key, below).
- `SharedVaultItem.keyEpoch Int @default(0)`: the generation each item was written under.
- `SharedVaultMemberPin` (`vaultId`, `memberId`, `ciphertext`, `iv`; owned by the owner): the
  fingerprint the owner confirmed for each member.

#### Key payload, version 2

```
payload = { "v": 2, "key": base64(raw 32-byte key), "epoch": n, "vaultId": vaultId }
ctx     = { shareId: vaultId, ownerId, recipientId: member, type: "SHARED_VAULT_KEY" }   // unchanged
```

Sealed and signed as today, so the epoch is inside the signed ciphertext. Today's payload
`{ "key" }` reads as epoch 0. A member's browser rejects a payload whose `vaultId` differs from the
vault it is opening.

#### Member pins (owner's browser)

When adding a member (and, for existing members, the first time the owner re-keys, after showing
each member's fingerprint for confirmation):

```
pin = encryptItem(owner's vault key, { "fingerprint": fp },
                  AAD "kc:v2-svault-member-pin|" + ownerId + "|" + vaultId + "|" + memberId)
```

Before sealing a new key for a member, the owner's browser checks the member's current public keys
against the pin. That stops a server from substituting its own key for a remaining member during a
re-key, which would give it the new key. Personal vault-key rotation re-encrypts these pins (same
AAD), like folder names.

#### Protocol: owner removes a member

In the owner's browser, with the vault open:

1. Generate a new random AES-256-GCM key `K'`; `epoch' = keyEpoch + 1`.
2. Re-encrypt every item and the vault name under `K'`, with the same AAD as today
   (`kc:v2-svault-item|<vaultId>|<itemId>|<type>`, `kc:v2-svault-name|<vaultId>`) and fresh IVs.
3. For each remaining member (the owner included): check the pin, then `sealShare` the v2 payload
   and `signShare` it.
4. Send everything to `rekeySharedVaultAction({ vaultId, removeUserId, expectedEpoch, items, name,
members })`. In one Serializable transaction the server checks: the caller is the owner;
   `keyEpoch = expectedEpoch`; the item ids are exactly the vault's current items; the member ids
   are exactly the current members minus `removeUserId`. Then it deletes the removed member's row,
   writes the new member rows, items (`keyEpoch = epoch'`) and name, sets `keyEpoch = epoch'` and
   clears `rekeyNeededAt`. Any mismatch → `VAULT_CHANGED_ERROR`; the browser reloads and retries once.

The old `removeSharedVaultMemberAction` stays only for a member **leaving**.

#### A member leaves

The member's row is deleted at once and `rekeyNeededAt` is set. The owner's browser re-keys (steps
1–4, with no one to remove) the next time the owner opens the vault, after a prompt. Until then,
every member sees "Someone left this vault. Until <owner> opens it, new items can still be read
with the old key." Owner removal and leaving both email the owner.

#### Writes during a re-key

Every item write carries `keyEpoch`. The server rejects a write whose epoch isn't the vault's
current one ("This vault's key changed: reload"), so nothing is written under a key that has
just been retired. A member's browser that sees a higher epoch reopens its key.

#### Rollback

The server could serve a member an old key row (old epoch) and hide newer items, so that the
member writes under a key the removed person knows. A member's browser keeps the highest epoch it
has seen per vault (`localStorage`, as the manifest counter does) and refuses to write when served
a lower one ("This vault's key is older than one you've seen"). On a new device this is trust on
first use, as in [ADR 0003](0003-vault-integrity.md).

#### What the server sees

That a re-key happened, when, the new epoch, which member was removed, and the same row counts and
sizes as before. Never a key.

#### Failure cases

| Case                                                    | Outcome                                                                                                                     |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Removed member kept the old key and gets old ciphertext | They can read what existed when they left (they could read it then). Nothing written after the re-key                       |
| Owner's browser crashes mid-way                         | Nothing is committed; the member is still in the vault; try again                                                           |
| An editor writes during the re-key                      | The transaction or the write fails on the epoch check; the loser reloads                                                    |
| Server substitutes a remaining member's public key      | The pin check fails; the owner is told which member's key changed                                                           |
| Server serves an old key or old epoch                   | Signature still verifies (it's a genuine old row), but the epoch high-water mark catches it on devices that saw the new one |
| Vault at the item limit (1,000) or member limit (20)    | One action re-encrypts at most 1,000 items; payload size is bounded by the existing limits                                  |
| Owner never opens the vault after someone leaves        | `rekeyNeededAt` stays set and every member keeps seeing the warning                                                         |

### New strings in `src/lib/crypto`

| String                                                           | Kind                          | Used by |
| ---------------------------------------------------------------- | ----------------------------- | ------- |
| `EMERGENCY_ACCESS`                                               | share type (in the share AAD) | Part A  |
| `kc:v2-ea-pin\|<contactId>\|<grantId>`                           | AAD                           | Part A  |
| `kc:v2-svault-member-pin\|<ownerId>\|<vaultId>\|<memberId>`      | AAD                           | Part B  |
| Payload `{ v: 1, vaultKey }` and `{ v: 2, key, epoch, vaultId }` | JSON inside sealed shares     | A and B |

Every AAD component is checked to contain no `|`, as today.

### Test vectors to add (`scripts/generate-test-vectors.mjs`, `docs/test-vectors.json`)

1. `emergencyAccess`: a sealed `EMERGENCY_ACCESS` share of the fixture vault key for a fixture
   contact (fixed contact key pair, ephemeral key and IVs, as `sharing` does): shared secret, HKDF
   salt and info, KEK, AAD, ciphertext, wrapped key; plus an owner signature over its
   `shareSignatureMessage` that must verify (ECDSA signatures are randomised, so the vector checks
   verification, not bytes).
2. `emergencyAccessPin`: `encryptItem` of a fixed pin under the fixture vault key with a fixed IV and
   the `kc:v2-ea-pin` AAD.
3. `sharedVaultKeyV2`: a sealed v2 payload (`epoch: 1`) for a fixture member.
4. `sharedVaultMemberPin`: as 2, with the `kc:v2-svault-member-pin` AAD.
5. Negative checks in `vectors.test.ts`: the emergency share fails to open with type
   `SHARED_VAULT_KEY`, another grant id or another contact id; a v2 payload with another `vaultId` is
   rejected; a pin fails under another grant or member id.

### Threat-model changes (when built)

- **Key hierarchy:** the vault key may also be sealed to emergency contacts; a shared vault key has
  an epoch.
- **New section "Emergency access":** the protocol above, and that the waiting period is enforced by
  the server only.
- **Attacks covered:** a removed shared-vault member can't read anything written after the re-key;
  substituted keys at emergency access or re-key time are caught by pins.
- **Attacks not covered:** a malicious server releasing emergency access early; a contact who used
  emergency access keeping the vault key until the owner rotates it, and holding the owner's
  sharing and signing keys until they are replaced; shared-vault key rollback on a device that never
  saw the newer epoch.
- **"What the server sees":** grants (who, waiting period, timestamps, access times) and re-key
  events. Update the README's security table and the landing page's server note to match.
- Remove "Removing a member doesn't rotate the vault key" from the shared-vault limits, here, in
  the threat model and in the README.

### Build checklist

- Prisma migration for the tables and columns above.
- Actions with `auth()`, `safeParse`, scoping by `session.user.id` and `requireRecentReauth` where
  stated: `createEmergencyGrantAction`, `acceptEmergencyGrantAction`, `requestEmergencyAccessAction`,
  `denyEmergencyAccessAction`, `approveEmergencyAccessAction`, `revokeEmergencyGrantAction`,
  `getEmergencyAccessAction`, `getEmergencyVaultAction`, `rekeySharedVaultAction`; item writes take
  `keyEpoch`; `rotateVaultKeyAction` deletes grants and re-encrypts member pins.
- Audit entries (no secret content): `vault.emergency.granted`, `.accepted`, `.requested`,
  `.denied`, `.approved`, `.revoked`, `.released`, `.accessed`; `vault.shared_vault.rekeyed`.
- Emails: request, 24 hours before release, release, access, grant revoked by account deletion,
  member left.
- UI: Settings → Emergency access (owner and contact sides), the read-only viewer, the re-key prompt
  and the warnings above.
- Tests: the vectors; unit tests for payload checks and pins; integration tests for the release
  rule, the state machine, scoping (IDOR), the epoch check and the re-key transaction; e2e for
  grant → request → wait (with a test clock) → open, deny, revoke, and remove-member → re-key.
