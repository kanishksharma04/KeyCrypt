# KeyCrypt threat model

This document describes what KeyCrypt protects, who it protects it from, and where the protection
stops. It describes the code as it is; the numbers here are checked against the source by
`src/lib/__tests__/threat-model-doc.test.ts`. To report a problem, see
[`SECURITY.md`](../SECURITY.md).

## Summary

KeyCrypt is a web password manager with a zero-knowledge design: every vault item is encrypted
**in the browser** with a key derived from a master password that never leaves the browser. The
server stores ciphertext and some metadata. A server breach, a database leak or a curious operator
should not reveal anyone's passwords, notes, item names or folder names.

The main limit is the one every web-based password manager shares: **the browser runs the
JavaScript the server sends**. A server that turns malicious can send code that steals the master
password the next time the user unlocks. See [Attacks not covered](#attacks-not-covered).

## Assets

| Asset                                   | Where it lives                                                         |
| --------------------------------------- | ---------------------------------------------------------------------- |
| Vault contents (secrets and item names) | Ciphertext on the server; plaintext only in the unlocked browser tab   |
| Folder names                            | Ciphertext on the server; plaintext only in the unlocked browser tab   |
| Master password                         | Typed into the browser; never stored or sent anywhere                  |
| Vault key                               | Random; wrapped (encrypted) on the server; unwrapped only in memory    |
| Recovery key                            | Shown to the user once; never stored by KeyCrypt                       |
| Account password                        | Sent to the server at sign-in; stored only as an Argon2id hash         |
| Account (session, email, 2FA)           | Server: session JWTs, email, encrypted TOTP secret, backup-code hashes |
| Exports                                 | Files on the user's device (encrypted JSON, or plain CSV)              |

## Attackers

1. **Database or backup thief**: gets a copy of the PostgreSQL database.
2. **Curious or compromised operator, passive**: can read everything the server stores and every
   request it receives, but serves the genuine application code.
3. **Network attacker**: can watch or tamper with traffic between the browser and the server.
4. **Online attacker**: knows or guesses a user's email and tries to sign in, or holds a stolen
   session cookie.
5. **Other users** of the same KeyCrypt instance.
6. **Malicious server, active**: changes the JavaScript it serves. Not defended against; see below.
7. **Attacker on the user's device**: malware, a malicious browser extension, or someone with the
   unlocked device. Not defended against; see below.

## Trust boundaries

```
 ┌───────────────── user's device ─────────────────┐
 │  browser tab (trusted while the code is honest) │
 │   master password → Argon2id → KEK → vault key  │
 │   encrypt / decrypt items and folder names      │
 └──────────────────────┬──────────────────────────┘
                        │ HTTPS (HSTS): ciphertext, metadata,
                        │ account password at sign-in only
 ┌──────────────────────▼──────────────────────────┐
 │  KeyCrypt server (Next.js) + PostgreSQL         │  ← stores ciphertext; never has the
 │  (optional: Upstash Redis for rate limits)      │    master password or vault key
 └─────────────────────────────────────────────────┘
          opt-in only, from the browser directly:
          api.pwnedpasswords.com (5-character SHA-1 prefixes)
```

- The **browser** is where plaintext exists. It must be trusted, and so must the code the server
  delivers to it.
- The **server** is trusted for availability, account authentication and access control (who may
  read which ciphertext), but **not** with vault confidentiality.
- **Have I Been Pwned** is contacted only when the user presses "Check for breached passwords".

## Cryptography (crypto v2)

All vault cryptography lives in `src/lib/crypto` and uses the Web Crypto API, plus `hash-wasm`
for Argon2id in a Web Worker.

### Key hierarchy

```
master password ──Argon2id(salt)──► KEK ──AES-GCM wrap──► wrapped vault key (stored)
recovery key ──HKDF-SHA-256(user id)──► recovery KEK ──AES-GCM wrap──► second wrapped copy (stored)
passkey PRF output ──HKDF-SHA-256(user id, credential id)──► PRF KEK ──AES-GCM wrap──► one copy per enrolled passkey (stored, optional)
vault key (random AES-256-GCM) ──► items, folder names, verification blob, sharing private key (optional)
sharing: item key (random, per share) ──► one shared copy; ECDH P-256(ephemeral, recipient) ──HKDF──► wraps the item key
```

- **Key derivation**: Argon2id with **64 MiB memory, 3 iterations, parallelism 1**, a 32-byte
  output and a random **16-byte salt** per vault (`src/lib/crypto/kdf.ts`). The parameters are
  stored in `VaultMeta.kdf`/`kdfParams`. The server accepts only Argon2id for new writes, and the
  browser bounds-checks stored parameters before deriving (so a malicious server can't hand it
  weak or huge ones).
- **Vault key**: a random 256-bit AES-GCM key, created in the browser at setup. It is stored on the
  server only **wrapped** (AES-GCM, fresh 12-byte IV) under the KEK (`key-wrapping.ts`). In memory
  it is a **non-extractable** `CryptoKey` (`vault-key.ts`), never persisted, and dropped when the
  vault locks. Changing the master password re-wraps the same key; items are not touched. The
  key can be **rotated** from Settings (below).
- **Vault-key rotation** (Settings → Vault key; `src/features/vault/rotate-vault-key.ts`,
  `rotateVaultKeyAction`): the browser generates a new random vault key and, after the master
  password unwraps the old one, decrypts every item (Trash included), every folder name and the
  sharing private key, and encrypts them again under the new key with the same AAD and fresh IVs.
  The new key is wrapped under the same master-password KEK and under a **new** recovery key (the
  old recovery key stops working), with a new verifier. The server stores it all in one
  Serializable transaction that requires the current wrapped key and exactly the current item and
  folder sets, deletes every passkey-unlock wrap (passkeys must be enrolled again to unlock), needs
  a recent account-password confirmation, and logs `vault.key.rotated` (counts only). Other open
  tabs in the same browser lock (`BroadcastChannel`, no key material).
- **Unlock check**: a known plaintext encrypted under the vault key (the verification blob) is
  decrypted in the browser. Nothing about the master password is compared on the server.
- **Recovery key**: 128 random bits shown once as grouped base32. A second KEK is derived with
  HKDF-SHA-256 (salt `keycrypt:recovery:v1`, info bound to the user id) and wraps the same vault
  key (`recovery.ts`). HKDF is fast, which is safe because the recovery key is high-entropy.
  Using it lets the user set a new master password.
- **Passkey unlock (optional, WebAuthn PRF)**: a passkey that supports the PRF extension returns
  32 secret bytes for a fixed, labelled input, only after user verification on the device. They
  never leave the browser. HKDF-SHA-256 (salt `keycrypt:prf:v1`, info bound to the user id and the
  credential id; labels distinct from the recovery key's) turns them into a KEK that wraps the same
  vault key (`prf.ts`); the server stores only that wrapped copy (`VaultUnlockKey`). Enrolling needs
  an unlocked vault, the master password (to unwrap a short-lived extractable copy) and a recent
  account-password confirmation; removing the passkey deletes its wrapped key. Vault setup offers
  this as its last step (`/vault/setup/passkey`): the master password just chosen is handed to that
  step in page memory only (`src/features/vault/new-master-password.ts`, never in the URL or storage)
  and dropped when the step ends or the page reloads. The master password always still works. **Limits**: PRF support depends on the browser and authenticator (not every
  passkey or browser offers it); a synced passkey (iCloud Keychain, Google Password Manager, a
  password manager) means the vault can be unlocked wherever that passkey syncs, so the vault is then
  only as safe as that account; anyone who can use the unlocked device's passkey (its PIN or
  biometrics) can unlock the vault; and, like the master password, it doesn't help against
  malicious JavaScript served by a compromised server.
- **Legacy (crypto v1)**: older vaults used `vaultKey = PBKDF2-SHA-256(master password, salt,
600,000 iterations)`. They are upgraded to v2 on unlock (after an account-password
  confirmation); an unlocked vault is always v2.

### Items and folders

- Every item is encrypted with **AES-256-GCM and a fresh random 96-bit IV**. The plaintext is
  `{ name, secret }`, so **item names are encrypted** together with usernames, passwords, URLs,
  notes, keys, authenticator (TOTP) secrets, SSH keys and passphrases, card numbers and CVVs, and
  identity details. An SSH key's fingerprint is computed in the browser (`src/lib/crypto/ssh.ts`),
  including on import, where a fingerprint in the file is never trusted, and a card's brand comes
  from its number. Both are stored inside the ciphertext.
- **Associated data (AAD)** binds each ciphertext to its row: `kc:v2|<userId>|<itemId>|<type>`.
  Item ids are random UUIDs generated in the browser before encryption, and the server refuses
  duplicates. A server that swaps ciphertexts between items, item types or users makes decryption
  fail instead of showing the wrong secret. The AAD has no version, so it does **not** stop the
  server returning an older ciphertext of the same item (see
  [Attacks not covered](#attacks-not-covered)).
- **Folder names** are encrypted the same way, with AAD `kc:v2-folder|<userId>|<folderId>`.
  The different prefix stops a folder name being passed off as an item.

### Sharing (optional, read-only)

`src/lib/crypto/sharing.ts`, `src/server/sharing-actions.ts`.

- **Key pairs.** A user who turns sharing on (Settings → Sharing) gets an **ECDH P-256** key pair
  generated in the browser. The public key (SPKI) is stored in plain text in `UserKeyPair`. The
  private key is exported once, encrypted with the vault key under AAD
  `kc:v2-sharing-key|<userId>`, and stored only like that. In memory it is non-extractable. The
  server refuses to replace an existing key pair. P-256 rather than X25519 because Web Crypto only
  gained X25519 in Chrome/Edge 133, Firefox 130 and Safari 17, and KeyCrypt targets older versions
  too. The reasoning is in the module. The same user also gets an **ECDSA P-256 signing key
  pair** (`signingPublicKey` in plain text; the private key encrypted with the vault key under AAD
  `kc:v2-signing-key|<userId>`), never replaced. Key pairs made before signed shares get one on the
  next unlock (`addSigningKeyAction`, audit `vault.sharing.signing_key_added`).
- **Sharing an item.** The owner's browser encrypts `{ name, secret }` under a **fresh AES-256-GCM
  item key**. A login's password history is left out. The browser then makes a new ephemeral P-256
  key pair, and ECDH with the recipient's public key plus HKDF-SHA-256 (salt `keycrypt:share:v1`,
  info bound to the share id, recipient id and both public keys) gives a KEK that wraps the item
  key. Both the ciphertext and the wrapped key use AAD
  `kc:v2-share|<shareId>|<ownerId>|<recipientId>|<type>`, so the server can't move a share to
  another row, owner, recipient or type. `SharedItem` stores the ciphertext, IVs, the ephemeral
  public key and the wrapped item key. **The owner must have sharing on**: the browser signs
  `"kc:v2-share-sig|" + AAD + "|" + hex(SHA-256(ciphertext)) + "|" + iv + "|" + wrappedKey + "|" +
wrapIv + "|" + ephemeral SPKI` with the owner's signing key, and `SharedItem.signature` stores it
  (the server checks it too, only to keep unverifiable shares out).
- **Who sent it.** The recipient's browser verifies the signature with the owner's signing public
  key and shows **"Verified sender"** with the owner's fingerprint, or **"Unverified sender"**
  for a missing signature (a share from before signed shares, or one the server stripped) or a
  signature that doesn't match (changed or made up). A share the server forges, even one sealed
  correctly for the recipient's key, can't carry the owner's signature.
- **Read-only snapshot.** The recipient decrypts in their browser and sees the item read-only
  under "Shared with me". **Edits don't propagate**: the copy is the item as it was when shared.
  Sharing again replaces the recipient's copy. Deleting the item (Trash purge), or either account,
  deletes the share. Moving the item to Trash doesn't.
- **Revoking** deletes the recipient's copy on the server. It can't take back what the recipient
  already saw, copied or kept, so change the secret if that matters. The recipient can also remove
  a share from their own list.
- **Finding a recipient.** The owner types an email, and the server returns that account's public
  key only if the account has turned sharing on. The answer is the same for "no account" and
  "sharing off". This is a new email-enumeration oracle, but a narrow one. Elsewhere, sign-up,
  sign-in and password reset don't reveal whether an email has an account. This lookup does, for
  accounts that **opted in** to sharing, and only to signed-in users, limited to 20 lookups per
  user per hour. The Settings screen says so before sharing is turned on.
- **Fingerprints.** The server chooses which public keys to return for an email, so a malicious
  server could hand the owner a key of its own and read the share, or give the recipient a signing
  key of its own for a sender. The fingerprint covers **both** of a user's public keys (SHA-256 of
  the encryption SPKI followed by the signing SPKI, 16 groups of 4 hex digits). The share dialog
  shows the recipient's before sharing, the recipient sees the sender's next to "Verified sender",
  and each user sees their own in Settings → Sharing. Comparing them out of band (in person, on a
  call) is what rules out substituted keys. Without that comparison, sharing trusts the server.
- Every action calls `auth()`, validates its input with Zod, scopes queries by the session user as
  owner or recipient, and writes audit events (`vault.sharing.enabled`,
  `vault.sharing.signing_key_added`, `vault.share.created`,
  `vault.share.revoked`, `vault.share.removed`). Sharing events go only in the acting user's
  activity log, because log entries carry the acting request's IP and browser.

### Shared vaults (families, optional)

`src/features/vault/shared-vaults.ts`, `src/server/shared-vault-actions.ts`;
[ADR 0005](adr/0005-shared-vaults-and-emergency-access.md).

- **Keys.** Each shared vault has its own random AES-256-GCM key, made in the owner's browser. It
  is sealed for each member's ECDH public key with `sealShare` (type `SHARED_VAULT_KEY`, AAD bound
  to vault, owner and member) and signed with the owner's signing key. A member's browser verifies
  that signature before using the key, so the server can't hand a member a key of its own; members
  compare the owner's fingerprint out of band. The vault name is encrypted under the vault key
  (AAD `kc:v2-svault-name|<vaultId>`) and each item as `{ name, secret }` (AAD
  `kc:v2-svault-item|<vaultId>|<itemId>|<type>`).
- **Roles,** enforced by the server on every action: owner (members, roles, delete), editor
  (items), viewer (read). Every query is scoped by the caller's membership; non-members get "not
  found". Audit events go to the acting user's log.
- **Limits.** Removing a member doesn't rotate the vault key: someone who kept it could read
  ciphertext a malicious server later gives them (move items to a new vault to cut them off
  completely). Shared vaults aren't covered by the vault manifest, so withheld or rolled-back shared
  items aren't detected. The server sees who is in which vault, roles, item types and counts.

### Operators (/admin)

`src/server/admin-actions.ts`, `src/app/admin/page.tsx`. Accounts listed in `ADMIN_EMAILS` can
open `/admin` after a recent account-password confirmation (`requireRecentReauth`); everyone else
gets a 404. It shows account records only (email, name, sign-up date, verified, disabled, whether a
vault exists), counts, which optional services are configured (names and states, never values) and
the last run of the daily job. An operator can **disable** an account (`User.disabledAt`: password
and passkey sign-in refused, `tokenVersion` bumped, and the session check rejects disabled
accounts) and re-enable it; not their own. Each change is logged as `admin.user.disabled` /
`admin.user.enabled` in the operator's activity log. **Send a test email** sends a fixed message
with no links to the operator's own address only (rate limited, 5 an hour); the browser gets
success or a generic error, never SMTP details, and it is logged as `admin.email.test`. This adds no new access to vault data: an
operator already controls the server and database, and vaults stay end-to-end encrypted.

### Vault integrity (manifest)

`src/lib/crypto/manifest.ts`, `src/features/vault/vault-manifest.ts`, `src/server/manifest.ts`;
design and trade-offs in [ADR 0003](adr/0003-vault-integrity.md).

- **What it records.** For every item, the hash of its exact stored IV and ciphertext (16 bytes of
  SHA-256), its type, folder, favourite flag and when the user moved it to Trash; and every folder
  id. Encoded canonically, encrypted with AES-GCM under the vault key with AAD
  `kc:v2-manifest|<userId>|<counter>`, and stored in `VaultMeta` with the counter in plain text.
- **Writes.** Every item and folder write (the web app, import, the extension, key rotation) sends
  the next manifest. The server applies the write and the manifest in one Serializable transaction
  only if its counter still equals the one the browser built on, then increments it; otherwise it
  answers that the vault changed, and the browser reloads the manifest and retries once.
- **Checks.** The vault list compares its rows and folders with the manifest; the Trash page
  compares its rows. Missing, unexpected and changed items, and folder differences, are shown in a
  warning. The browser keeps the highest counter it has seen (`localStorage`, not secret) and warns
  if the server serves a lower one, or no manifest after there was one.
- **First use.** A vault without a manifest (created before this) gets one on its next load, built
  from what the server serves at that moment.

### Account security (separate from the vault)

- **Account password**: hashed on the server with Argon2id (`@node-rs/argon2`, 19 MiB, 2
  iterations). It is a different secret from the master password; the app refuses a master
  password equal to the account password (checked in the browser).
- **Sessions**: Auth.js JWTs (7-day maximum), revocable by bumping `User.tokenVersion` ("sign out
  of all devices", password reset, email change). Revocation takes effect within 60 seconds.
- **Changing the email address**: needs a recent account-password confirmation and is rate limited
  (3 requests per user per hour). A single-use link valid for 1 hour goes to the new address and a
  notice to the current one; the change happens only when the link is confirmed (a button, not on
  page load), then ends every session. If the new address already has an account, it gets a notice
  instead of a link and the requester sees the same answer, so the request reveals nothing about
  other accounts. The vault is untouched: its keys don't depend on the email.
- **Re-authentication**: destructive actions (master-password change, sign out everywhere, plain
  CSV export, recovery-key changes, two-factor changes, account deletion) need the account password
  confirmed within the last 5 minutes (an HMAC-signed cookie).
- **Two-factor sign-in (optional)**: TOTP. The secret is encrypted on the server with AES-256-GCM
  under `TOTP_ENCRYPTION_KEY` (the server can decrypt it; it has to, to check codes). There are
  10 one-time backup codes, stored as Argon2 hashes.
- **Passkeys (optional)**: WebAuthn credentials for signing in to the account
  (`src/lib/webauthn.ts`, `@simplewebauthn/server`). Discoverable, with user verification required;
  the relying-party ID and origin come from `NEXT_PUBLIC_APP_URL`. Challenges are stored on the
  server, valid for 5 minutes and single use; the signature counter must increase (a cloned key is
  refused). A passkey with user verification counts as both factors, so TOTP isn't asked for on top.
  Adding or removing one needs a recent account-password confirmation. **Passkey sign-in never
  touches the vault key**: after a passkey sign-in the vault is still locked. A passkey unlocks the
  vault only if it was separately enrolled for that (PRF, below).
- **Rate limits**: on sign-in, checked in order: 5 attempts per IP per 15 minutes, 10 per email from
  one IP per 15 minutes, and 100 per email per hour across all IPs. An attempt a stricter limit
  refused never counts toward the next, so one IP can't fill the per-email ceiling. Also per IP on
  passkey sign-in, and per user on re-authentication and 2FA codes (`src/lib/rate-limit.ts`).
  Limits are shared across server instances only with Upstash Redis
  (`UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN`). Without it each instance counts in its own
  memory: exact for one long-running container, but on serverless hosts (Vercel) an attacker spread
  over several instances gets each instance's limit; the admin page and a start-up log line warn
  about this.

### Exports

- **Encrypted export** (`keycrypt-export` v2): the key is derived from a separate export password
  with Argon2id and the vault's parameters (64 MiB, 3 iterations, parallelism 1, fresh 16-byte
  salt), in the KDF Web Worker, then the payload is encrypted with AES-256-GCM. The KDF and its
  parameters are recorded in the file header and bounds-checked with the vault KDF limits before
  deriving, so a crafted file can't make the browser hang or run out of memory. It is built in the
  browser. Files in the older v1 format (PBKDF2-SHA-256, 600,000 iterations) can still be
  imported, but are no longer written.
- **CSV export**: plain text, after an account-password confirmation. The user is warned.

### Browser extension

The extension (`extension/`, Manifest V3) uses the same crypto module. It fetches the vault metadata
and item ciphertext from `/api/ext/*` with the session cookie and does all crypto locally.

- **Where the key lives.** The master password goes from the popup to the extension's background
  service worker (extension-internal messaging), which derives the KEK and keeps the vault key as a
  non-extractable `CryptoKey` **in memory only**, for a limited time (10 minutes by default; 1 to
  60 in the popup). It is dropped on timeout, on Lock, as soon as the KeyCrypt session cookie is
  removed (sign-out, `chrome.cookies.onChanged`), if a different account is signed in, when the
  browser closes, whenever the browser stops the worker, and when the user switches to another
  server. It is never written to `chrome.storage` or to disk. While unlocked, anyone
  with access to the browser profile can open the popup and fill logins without the master
  password, as with the web app's unlocked tab.
- **Vault manifest.** Every time the popup loads the vault, the extension opens the stored
  manifest with the vault key and compares it with the logins and authenticator keys the server
  served, with the web app's rules (`extension/src/integrity.ts`, through `keycrypt/crypto`):
  an item hidden, added, replaced by another ciphertext, given another type or brought back from
  Trash, a manifest that doesn't open, or a counter lower than one it has already seen shows
  "Your vault may have been changed on the server" above the logins. Before warning it fetches
  everything once more, in case another device wrote in between. Folders and favourites aren't
  served to the extension, so the web app checks those. A vault without a manifest yet isn't
  checked (the web app creates the first one).
- **Which server.** The user enters their KeyCrypt server's address in the popup (the build's
  default is suggested). Only `https://` addresses are accepted (plus local `http://` addresses on
  development builds), the extension asks for host access to that origin only, and it stores the
  address, and nothing else, in `chrome.storage.local` (`extension/src/server-url.ts`). Someone
  who talks a user into entering a hostile server gains nothing the web app wouldn't give them:
  unlocking happens in the extension with the master password, which is never sent, and the
  browser bounds-checks the KDF settings any server returns. The user would be signing in to,
  and saving new logins on, that server, so the popup always shows the server's host.
- **Filling.** Only the active tab after a click (`activeTab`), on `https://` pages whose host
  matches the saved login; the injected script refuses to fill if the page's host changed. TOTP
  codes are filled the same way, for logins with a key (matched by the login's URL) and for
  authenticator items whose issuer equals the site's name or whose account is at the site's
  domain. Authenticator items have no URL, so a look-alike domain with the same name under
  another top-level domain would be offered the code too.
- **Saving new logins (opt-in).** Turning on "Offer to save new logins" grants the optional
  `https://*/*` host permission and registers a content script on https pages. When a form with
  one password field is submitted, the script sends the username and password to the background
  worker, which keeps them **in memory for at most 5 minutes** (badge on the toolbar icon) until
  the user saves or dismisses them in the popup. Saving encrypts the login in the extension (item
  id generated there and bound into the AAD) and sends only ciphertext to `POST /api/ext/items`,
  which requires the session, accepts logins only, enforces the item cap, logs
  `vault.item.create` (source `extension`), and refuses web-page origins and non-JSON bodies
  (CSRF).
- **Who may talk to the background worker.** The content script runs inside web pages and has the
  extension's id, so the id alone proves nothing. The worker (`extension/src/sender.ts`) answers
  every request other than "login-submitted", above all `status`, which returns the decrypted
  logins, only for the extension's own pages: a `sender.url` under the extension's base URL. The
  browser sets that from the frame's real URL, and a content script's frame is always the web
  page. A content script (a web page in a tab) may only send "login-submitted". Messages from
  other extensions are refused. So even a compromised page renderer can only hand the worker a login to
  offer for saving, never read the vault.

### Offline copy on the device (installable app)

The app is installable (web app manifest) and a service worker (`public/sw.js`) caches the app
shell and the `/offline` page; it never caches API responses or vault data. After each online load
of the vault, the browser keeps the latest **encrypted** vault in IndexedDB
(`src/features/vault/offline-cache.ts`): the salt, KDF parameters, wrapped vault key and verifier,
and each item's ciphertext row, copied through a whitelist. Never the master password, the vault
key, the recovery copy of the key, or anything decrypted. Offline, `/offline` unlocks that copy with
the master password (same Argon2id derivation and bounds checks) and shows the items read-only. The
copy is removed on sign-out, on account deletion, on "Sign out of all devices", and on the next
online visit to the sign-in page (where a device whose session expired or was revoked ends up).

This means **encrypted vault data now persists on the device**, like an encrypted export: someone
with access to the device's browser profile can copy it and guess master passwords offline at the
cost of one Argon2id (64 MiB) per guess, exactly as with a stolen server database. A copy can be
up to one online visit old, and it stays until one of the events above.

## What the server sees

**Never**: the master password, the vault key, the recovery key, decrypted secrets, item names or
folder names.

**Stored or seen in plain text**:

- the account email and name, and the account password while signing in, signing up, resetting it
  or confirming it (only its Argon2id hash is stored);
- for each item: its **type** (login, secure note, API key, Wi-Fi password, authenticator, SSH
  key, payment card or identity, so the server knows, say, how many cards a vault holds), **favourite** flag, **folder** (which items share a folder, not the
  folder's name), **created/updated times**, and **when it was moved to Trash** (`deletedAt`;
  trashed items are purged 30 days later); the ciphertext reveals roughly how large each item
  is, and the row count reveals how many items there are;
- vault metadata: when the recovery key was created and when the user confirmed saving it
  (`recoveryCreatedAt`, `recoveryConfirmedAt`, for the dashboard reminder), salt, KDF parameters,
  the wrapped vault key (two copies with a recovery key) and
  the verification blob;
- the TOTP secret (encrypted with a server key the server holds) and backup-code hashes;
- for each passkey: its credential id, public key, signature counter, name, and when it was added
  and last used; WebAuthn challenges for 5 minutes at most; for passkeys set up to unlock the vault,
  a copy of the vault key wrapped under the passkey's PRF-derived key (useless without the passkey);
- for shared vaults: who is in which vault and with which role, each member's sealed copy of the
  vault key and the owner's signature on it, and the vault's name and items as ciphertext with their
  types and timestamps;
- for sharing (if turned on): each user's sharing and signing **public keys** and their private
  keys encrypted under the vault key; for each share, **who shared with whom**, which item and its
  type, when, the ciphertext and wrapped item key (useless without the recipient's private key),
  and the owner's signature;
- an **audit log** of account events with timestamp, **IP address and browser (user agent)**,
  item type on create and export format, kept for **180 days** by default (`AUDIT_RETENTION_DAYS`,
  7 to 365 days, set by the operator and shown on `/privacy`; older entries are deleted by a
  daily job, `GET /api/cron/prune-audit`, and, where no scheduler runs, by the server itself at most
  once a day);
- session cookies, client IPs and emails (for rate limiting), and normal request logs;
- **server error logs**: one JSON line per failed request on the server's stdout (route pattern,
  method, error name, digest, time and the error message, cut to 300 characters with emails, URLs
  with credentials, query strings, tokens and ciphertext-like strings redacted). Request bodies,
  headers, cookies, form data and server-action arguments are never logged, and nothing is sent to
  a third party. Errors in the browser are never reported, since they could contain decrypted
  data (`src/lib/error-report.ts`).

**Have I Been Pwned** (only if the user runs the breach check) sees the first 5 hex characters of
each password's SHA-1 and the user's IP address. The full hash and the password stay in the
browser.

## Attacks covered

| Attack                                          | Mitigation                                                                                                                                                                                                       |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Database or backup leak                         | Only ciphertext, wrapped keys and hashes. Offline guessing of a master password costs one Argon2id (64 MiB) per guess.                                                                                           |
| Passive malicious operator                      | Same as above. The server never receives the master password, vault key or plaintext.                                                                                                                            |
| Swapping or replaying ciphertext between rows   | Between rows only: AES-GCM with AAD bound to user, item or folder id, and type, so a ciphertext moved to another row fails to decrypt. Replaying an older ciphertext of the same row is not covered (see below). |
| Server supplying weak or extreme KDF parameters | The browser bounds-checks KDF parameters before deriving; new writes must be Argon2id.                                                                                                                           |
| Network eavesdropping or tampering              | HTTPS with HSTS in production. Even without TLS, vault data is ciphertext (but see "malicious JavaScript").                                                                                                      |
| Credential stuffing and brute force on sign-in  | Argon2id account hashes, per-IP and per-email rate limits (shared across instances only with Upstash Redis), the same response for unknown emails, optional TOTP.                                                |
| Stolen session cookie                           | The vault still needs the master password. Destructive actions need the account password. Sessions can be revoked everywhere.                                                                                    |
| Server or user moving a shared copy             | Share ciphertext and wrapped key are bound to share id, owner, recipient and type (AAD); the KEK is bound to both public keys. Covered by unit tests.                                                            |
| Other users (IDOR)                              | Every server action and query is scoped by the session user's id; ids in updates and deletes are filtered by owner. Covered by integration tests.                                                                |
| XSS                                             | React escaping, a nonce-based CSP with no `unsafe-inline` scripts, `frame-ancestors 'none'`, and `connect-src` limited to the app and HIBP.                                                                      |
| Clickjacking                                    | `frame-ancestors 'none'` and `X-Frame-Options`.                                                                                                                                                                  |
| Shoulder surfing and walk-away                  | Secrets hidden until revealed. Auto-lock after 15 minutes of inactivity or 5 minutes in a hidden tab. The clipboard is cleared 30 seconds after a copy.                                                          |
| Forgotten master password                       | The recovery key (if saved). Without it, the vault can't be recovered by anyone, including the operator.                                                                                                         |

## Attacks not covered

- **Malicious server-delivered JavaScript.** The browser trusts the code the server serves. An
  attacker who controls the server, the deployment pipeline or a dependency can ship code that
  records the master password or decrypted items the next time a user unlocks. Every web-based
  password manager has this limit. Self-hosting, reviewing changes, a committed lockfile with
  pinned versions, and an allow-list for dependency install scripts (`pnpm-workspace.yaml`)
  reduce the risk; they don't remove it. Each release publishes SHA-256 hashes of every file in
  `/_next/static` and of the service worker (`/sw.js`), and the verifier downloads each one by
  path, including the unlock page's code and the Argon2id worker that no signed-out page
  references, so anyone can check that a deployment serves the published build
  ([verifying builds](verifying-builds.md)); that catches a server serving different code, not a
  compromised build pipeline, and only for the responses the checker receives. Since 0.4.0 the
  hosted demo is deployed from exactly the output the release workflow hashed (`vercel deploy
--prebuilt`), CI fails if two builds of one commit differ, and the manifest and Docker image
  carry keyless Sigstore signatures naming the workflow and tag that built them.
- **A compromised device.** Malware, keyloggers, malicious browser extensions or someone with
  access to an unlocked browser can read the master password or decrypted data. KeyCrypt can't
  protect secrets on a device the attacker controls.
- **Phishing.** A look-alike site can capture the account password, the master password and TOTP
  codes. Two-factor sign-in by TOTP does not stop real-time phishing. **Passkey sign-in** is
  phishing-resistant for the account (the browser only uses a passkey on the origin it was made
  for, and the server checks the origin), but only if the user signs in with the passkey: the
  account password still works, and the vault is still unlocked by typing the master password,
  which a look-alike page can capture.
- **An old master password together with an old wrapped key, before a rotation.** Changing the
  master password re-wraps the same vault key; it doesn't rotate it. Someone who learned the old
  master password (or holds an old recovery key) and also a copy of the vault key wrapped under it
  (a database backup, the encrypted offline copy on a device, a leaked `VaultMeta` row) can derive
  the vault key. **Rotating the vault key** (above) limits this to what that copy already
  contained: items added or changed after the rotation are encrypted under the new key, and the
  old wraps, old recovery key and old offline copies can't decrypt them. It can't take back data
  that was in the copy before the rotation. Offline copies on other devices keep the old key and
  old ciphertext until those devices next load the vault online, and a browser extension or tab
  in another browser that is still unlocked holds the old key until it locks.
- **Weak master passwords.** Argon2id slows offline guessing but can't save a password that's in
  a wordlist. Every password a person chooses (account and master) must be at least 12 characters
  and rated Strong by zxcvbn (`src/schemas/password.ts`; the server re-checks account passwords),
  with no character-class rules, so "Password123!" is refused and a long passphrase is accepted.
  zxcvbn can still overrate a password that is personal but not in its dictionaries, and the
  master-password check runs only in the browser, so a modified client could skip it.
- **Metadata analysis.** Item types, counts, sizes, timestamps, favourites, folder membership and
  the activity log (IP addresses, browsers) are visible to the server, as listed above.
- **The offline copy on a device someone else controls.** If a device is lost before the
  user signs out there, its encrypted offline copy stays in that browser profile until the device
  is next online on the sign-in page; it is protected by the master password (Argon2id) only. A
  revoked session can't refresh or read it, but can't delete it remotely either.
- **Plain CSV exports and imported files.** Once a plain export, or an export from another
  password manager, is on disk, it is protected only by the device.
- **Rollback, withholding and metadata changes, outside what the vault manifest covers.** The
  vault manifest (below, and [ADR 0003](adr/0003-vault-integrity.md)) detects an item rolled back
  to an older ciphertext, items or folders left out or deleted, and changed favourite, folder or
  Trash state, and the browser shows a warning. It does **not** cover: anything the server changed
  before the vault's first manifest was written (trust on first use); a whole-vault rollback served
  to a browser that has never seen a newer manifest; the created/updated timestamps; and shares and
  the activity log. The browser extension checks the logins and authenticator keys it loads (not
  folders or favourites, which it doesn't receive), and remembers the highest counter it has seen
  only while its background worker runs. Items in
  Trash for more than 30 days may be missing without a warning (the daily purge deletes them).
  Detection isn't prevention: the server can still refuse to serve the vault.
- **A substituted public key when sharing.** A malicious server can return its own public key for
  a recipient's email and read anything shared "with" them. Only comparing key fingerprints out of
  band rules this out; KeyCrypt can't check it for the user.
- **Taking back a shared secret.** Revoking deletes the recipient's copy on the server, but they
  may already have seen or copied it. A shared copy is also a snapshot: if the owner changes the
  password and doesn't share again, the recipient keeps the old one. The server can withhold
  shares or keep serving a revoked one, as with items.
- **A forged share sender, when the recipient ignores the warning or skips the fingerprint.**
  Shares are signed by their owner, so a share the server makes up or changes shows as
  "Unverified sender". The server can still (a) strip signatures, which looks the same as a share
  from before signed shares, (b) hand the recipient a signing key of its own for the sender,
  which only an out-of-band fingerprint comparison catches, and (c) withhold shares.
- **Locking someone out of password sign-in, with many IP addresses.** The per-email ceiling (100
  attempts per hour across all IPs) only counts attempts the per-IP limits let through, so one
  address adds at most 20 an hour and can't lock anyone out. Someone with five or more addresses
  working together for the whole hour can still block a user's password sign-in by sending wrong
  passwords. It stops guessing, not access to the vault, and passkey sign-in (limited per IP, not
  per email) still works.
- **Who shares with whom.** Sharing metadata (the two accounts, the item, its type and the time)
  is visible to the server, and the recipient lookup tells a signed-in user whether an email
  belongs to an account with sharing on (rate limited).
- **Denial of service and data loss.** The operator can stop serving the vault altogether. Keep
  encrypted exports as backups.
- **Side channels in the browser**, such as memory inspection while the vault is unlocked.
  JavaScript strings holding decrypted values can't be reliably wiped.

## Future work

## Reporting

See [`SECURITY.md`](../SECURITY.md) and [`/.well-known/security.txt`](../public/.well-known/security.txt).
