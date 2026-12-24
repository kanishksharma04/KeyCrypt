# KeyCrypt security review pack

This document is for an independent reviewer of KeyCrypt's cryptography and of the code that
moves keys and ciphertext around. It is meant to be enough to start from: what to read, what
must always be true, how keys and data flow, what is already known to be out of reach, and how to
run every test. The [threat model](threat-model.md) is the longer reference; this pack points into
it rather than repeating it.

KeyCrypt has **not** had an independent audit yet. Findings go through
[SECURITY.md](../SECURITY.md) (GitHub private vulnerability reporting). The request for proposals
for that audit, with the commit to review, is [docs/audit/request-for-proposals.md](audit/request-for-proposals.md).

Last refreshed 8 December 2026, for release `v0.5.0` (commit `4cd115b`,
`4cd115b228ceb4ac3c438af266a9179e2b654b8a`): passkeys and PRF unlock, signed shares, vault-key
rotation, the vault manifest (in the web app and the extension), shared vaults and encrypted
imports included.

**New since the first edition of this pack (26 November 2026):**

| Change                                                                     | Where to look                                                                                      |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Encrypted imports: Bitwarden encrypted exports, KeePass databases          | [§5 Encrypted imports](#encrypted-imports), [ADR 0004](adr/0004-encrypted-imports.md)              |
| Shared vaults (families) with owner, editor and viewer roles               | [§5 Shared vaults](#shared-vaults), [ADR 0005](adr/0005-shared-vaults-and-emergency-access.md)     |
| The browser extension checks the vault manifest                            | [§5 Vault manifest](#vault-manifest), `extension/src/integrity.ts`                                 |
| Operator page (`/admin`): account records and configuration health only    | [§1](#1-scope), threat model "Operators (/admin)"                                                  |
| Servers without email delivery: accounts verified at sign-up, no reset     | [§8](#8-known-limitations)                                                                         |
| Crypto feature freeze until the audit report                               | [Size budget](#size-budget), [ADR 0002 addendum](adr/0002-product-direction.md)                    |
| Release: production smoke test after deploy, automatic rollback on failure | `.github/workflows/release.yml`, `scripts/smoke-test.mjs`                                          |
| No polynomial regexes in SSH and TOTP parsing                              | `src/lib/crypto/ssh.ts`, `totp.ts` (only bug fixes in the crypto core since)                       |
| Zod 4 and Prisma 7 (driver adapter `@prisma/adapter-pg`, no native engine) | `src/schemas/*`, `src/lib/db.ts`; behaviour unchanged, every server action still answers as before |

## Contents

1. [Scope](#1-scope)
2. [Getting started](#2-getting-started)
3. [Invariants](#3-invariants)
4. [Key hierarchy](#4-key-hierarchy)
5. [Data flows](#5-data-flows)
6. [Formats and test vectors](#6-formats-and-test-vectors)
7. [Server, extension API and CSP](#7-server-extension-api-and-csp)
8. [Known limitations](#8-known-limitations)
9. [Suggested questions](#9-suggested-questions)

## 1. Scope

| Area              | Files                                                                                                                                                                                           | Why it matters                                                                                            |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Crypto primitives | `src/lib/crypto/*` (public API: `index.ts`)                                                                                                                                                     | Every key derivation, wrap, encryption and AAD lives here. Nothing else may implement crypto.             |
| Browser flows     | `src/features/vault/vault-crypto.ts` (setup, unlock, v1→v2 upgrade, recovery), `change-master-password.ts`, `passkey-unlock.ts`, `sharing.ts`, `rotate-vault-key.ts`                            | Where keys are derived, unwrapped and re-wrapped, and where extractable copies briefly exist.             |
| Vault manifest    | `src/lib/crypto/manifest.ts`, `src/features/vault/vault-manifest.ts`, `vault-writes.ts`, `vault-integrity.tsx`, `src/server/manifest.ts`                                                        | Detects withheld, rolled-back and changed items ([ADR 0003](adr/0003-vault-integrity.md)).                |
| Payload modules   | `src/features/vault/item-payload.ts` (`sealItem`/`openItem`), `folder-payload.ts` (`sealFolderName`), `src/features/vault/import/seal.ts`                                                       | The plaintext envelopes and which AAD each ciphertext is bound to.                                        |
| Key in memory     | `src/lib/crypto/vault-key.ts`, `src/providers/vault-lock-provider.tsx`, `src/lib/vault-lock.ts`                                                                                                 | Non-extractable vault key, auto-lock.                                                                     |
| Server actions    | `src/server/*.ts` (`"use server"`), schemas in `src/schemas/server.ts` and `src/schemas/auth.ts`                                                                                                | Must accept and return ciphertext only, scope every query by the session user, validate every input.      |
| Auth              | `src/lib/auth.ts`, `auth.config.ts`, `authorize-credentials.ts`, `authorize-passkey.ts`, `webauthn.ts`, `two-factor.ts`, `reauth.ts`, `session-version.ts`, `password.ts`, `rate-limit.ts`      | Protects the account (not the vault). A bypass gives ciphertext and metadata, not plaintext.              |
| Extension API     | `src/app/api/ext/items/route.ts`, `vault-meta/route.ts`, `manifest/route.ts`, `extension/src/*` (manifest check: `extension/src/integrity.ts`)                                                  | Same crypto (`keycrypt/crypto` = `src/lib/crypto/index.ts`), session cookie, CSRF checks.                 |
| Headers and CSP   | `src/proxy.ts` (`buildCsp`), `next.config.ts`                                                                                                                                                   | The main defence against injected script is the CSP; see [§7](#csp).                                      |
| Shared vaults     | `src/features/vault/shared-vaults.ts`, `shared-vaults-view.tsx`, `src/server/shared-vault-actions.ts` ([ADR 0005](adr/0005-shared-vaults-and-emergency-access.md))                              | A per-vault key sealed and signed for each member; roles enforced by the server.                          |
| Encrypted imports | `src/lib/crypto/bitwarden-export.ts`, `src/lib/crypto/kdbx.ts`, and the `kdbxweb` dependency (KDBX parsing and decryption, outside `src/lib/crypto`; [ADR 0004](adr/0004-encrypted-imports.md)) | Untrusted files decrypted in the browser; KDF settings from the file are bounds-checked.                  |
| Offline copy      | `src/features/vault/offline-cache.ts`, `public/sw.js`                                                                                                                                           | Encrypted vault persisted in IndexedDB.                                                                   |
| Operators         | `src/server/admin-actions.ts`, `src/lib/admin.ts`, `src/lib/config-health.ts`                                                                                                                   | `ADMIN_EMAILS` accounts, after re-authentication; account records only, never vault data.                 |
| Email (optional)  | `src/lib/email.ts`, `src/server/auth-actions.ts` (sign-up, verification, reset), `src/lib/authorize-credentials.ts`                                                                             | Without SMTP, accounts are verified at sign-up and password reset is off; see [§8](#8-known-limitations). |

Out of scope for a crypto review, but listed in the threat model: hosting, the database, email
delivery, and the browser itself.

### Size budget

The crypto core is kept small on purpose, so it can be read end to end. `pnpm check:budget`
(run in CI) counts code lines in `src/lib/crypto`: non-blank lines that aren't only a comment,
without tests and without the EFF wordlist (data, checked by a test).

**Budget: 2,100 code lines**. It started at 1,785 (measured at 1,550 on 24 November 2026, plus
about 15%), was raised to 1,950 by [ADR 0003](adr/0003-vault-integrity.md) for the vault manifest
and to 2,100 by [ADR 0004](adr/0004-encrypted-imports.md) for encrypted imports. The
number lives in `scripts/lib/crypto-budget.mjs`; raising it needs an ADR in [docs/adr](adr/) that
explains what auditors gain from reading more. `pnpm check:budget --files` lists lines per file.
At `v0.5.0` the core is 2,061 code lines in 27 files.

**Crypto feature freeze.** From 7 December 2026 until the audit report is published, the crypto
core takes only bug and security fixes: no new algorithms, key types, KDFs, payload formats, AAD
labels or modules, and the budget can't be raised
([ADR 0002 addendum](adr/0002-product-direction.md)). The code you review is the code that ships
until your findings are fixed.

## 2. Getting started

Requirements: Node 22 or newer, pnpm 11, PostgreSQL 16 (or Docker for the bundled test database).

```bash
git clone https://github.com/kanishksharma04/KeyCrypt.git && cd KeyCrypt
pnpm install
cp .env.example .env          # set DATABASE_URL, AUTH_SECRET, NEXT_PUBLIC_APP_URL
```

The test database for integration and end-to-end tests:

```bash
docker compose -f docker-compose.test.yml up -d --wait
export DATABASE_URL_TEST=postgresql://keycrypt:keycrypt@localhost:54329/keycrypt_test
```

Every test suite:

| Command                                          | What it runs                                                                                                                                                                                | Needs               |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| `pnpm test`                                      | Vitest unit tests: crypto, payload modules, dialogs (jsdom), import/export, scripts. Includes the [test vectors](#6-formats-and-test-vectors) (`src/lib/crypto/__tests__/vectors.test.ts`). | nothing             |
| `pnpm test:coverage`                             | The same with coverage thresholds (stricter for `src/lib/crypto`).                                                                                                                          | nothing             |
| `pnpm test:integration`                          | Server actions against a real Postgres: IDOR, validation, re-auth, rate limits, audit events.                                                                                               | `DATABASE_URL_TEST` |
| `pnpm test:e2e`                                  | Playwright against a production build: sign-up to unlock, item types, sharing, passkeys (virtual authenticator), offline copy, security headers.                                            | `DATABASE_URL_TEST` |
| `pnpm test:extension`                            | The browser extension (Chromium) against a production build.                                                                                                                                | `DATABASE_URL_TEST` |
| `pnpm test:docker`                               | The Docker image end to end.                                                                                                                                                                | Docker              |
| `node scripts/generate-test-vectors.mjs --check` | Checks that `docs/test-vectors.json` is what the reference implementation produces.                                                                                                         | nothing             |
| `pnpm typecheck`, `pnpm lint`                    | TypeScript (`strict`, `noUncheckedIndexedAccess`) and ESLint.                                                                                                                               | nothing             |

`pnpm dev` runs the app on <http://localhost:3000>. In development, rate limits are off and the
CSP allows `'unsafe-eval'` (for hot reload); production builds don't.

## 3. Invariants

These must hold everywhere. A counterexample to any of them is a finding.

**Zero knowledge (from CLAUDE.md's hard rules and the threat model)**

1. The **master password**, the **vault key**, the **recovery key**, a passkey's **PRF output** and
   any **decrypted** item, folder name or shared item never leave the browser (or the extension).
   Server actions and API routes accept and return ciphertext, wrapped keys and public keys only.
2. All cryptography is in `src/lib/crypto` and is imported only through `index.ts`.
3. Randomness comes from `crypto.getRandomValues` (browser) or Node's `randomBytes` (server),
   never `Math.random`.
4. Every AES-GCM encryption uses a **fresh random 96-bit IV**. There is no deterministic
   encryption anywhere in the app (the vectors fix IVs only to make outputs reproducible).
5. In memory, the vault key is always a **non-extractable** `CryptoKey`. An extractable copy
   exists only briefly, to re-wrap it (master-password change, recovery key, passkey
   enrolment, v1→v2 upgrade, and the new key during key rotation), and is never stored.

**Binding (AAD)**

6. Every item ciphertext is bound to `kc:v2|<userId>|<itemId>|<type>`, every folder name to
   `kc:v2-folder|<userId>|<folderId>`, and every share (ciphertext and wrapped item key) to
   `kc:v2-share|<shareId>|<ownerId>|<recipientId>|<type>`. The sharing private key is bound to
   `kc:v2-sharing-key|<userId>`, the signing private key to `kc:v2-signing-key|<userId>`, and the
   vault manifest to `kc:v2-manifest|<userId>|<counter>`. Shared vault items are bound to
   `kc:v2-svault-item|<vaultId>|<itemId>|<type>` and names to `kc:v2-svault-name|<vaultId>`; a
   member's copy of a shared vault key is a share of type `SHARED_VAULT_KEY`. Ids are generated in the browser before
   encryption, so a server can't choose them after the fact, and AAD components may not contain `|`.
7. Each KEK has its own domain-separated derivation: Argon2id for the master password;
   HKDF-SHA-256 with distinct salts and info labels for the recovery key (`keycrypt:recovery…`),
   passkey PRF (`keycrypt:prf…`) and sharing (`keycrypt:share…`). KEKs can only wrap and unwrap
   keys (`wrapKey`/`unwrapKey`), never encrypt data.

**Authenticity beyond confidentiality**

- A share is signed by its owner (ECDSA P-256, SHA-256) over
  `kc:v2-share-sig|<share AAD>|<hex SHA-256(ciphertext)>|<iv>|<wrappedKey>|<wrapIv>|<ephemeral SPKI>`;
  the recipient's browser verifies it with the owner's signing public key before showing
  "Verified sender".
- Every item or folder write carries the next vault manifest; the server stores it only if its
  counter equals the counter the browser built on (Serializable transaction). The browser checks
  the rows each page shows against the manifest and the highest counter it has seen.

**Untrusted server input**

8. The browser bounds-checks every KDF parameter it receives (`parseKdfConfig`, `KDF_LIMITS`)
   before deriving, for vaults and for export files.
9. A ciphertext that fails authentication is never shown as data. Rows that fail to decrypt
   appear as "Unreadable item" with an empty secret.
10. SSH fingerprints and card brands are computed in the browser, never trusted from a file.

**Server**

11. Every server action calls `auth()`, returns early without a session, `safeParse`s its input
    first and answers `{ error: "Invalid input" }` without echoing it.
12. Every Prisma query is scoped by the session user (`userId`, or `ownerId`/`recipientId` for
    shares) in its `where`, including updates and deletes, so an id from another user matches
    nothing.
13. Destructive actions need a recent account-password confirmation (`requireRecentReauth`).
14. Nothing secret is logged, toasted or written to the audit log.

## 4. Key hierarchy

```
                       master password                     (never leaves the browser)
                              │
              Argon2id(salt 16 B, 64 MiB, t=3, p=1, 32 B)   src/lib/crypto/kdf.ts
                              ▼
                        master KEK ───────AES-GCM wrap────┐
                                                          │
 recovery key (128 bit, base32) ─HKDF-SHA-256─► recovery KEK ─AES-GCM wrap─┤
   salt "keycrypt:recovery:v1", info "keycrypt:recovery-kek:v1|<userId>"      │
                                                                          │   ┌───────────────────────┐
 passkey PRF output (32 B) ─HKDF-SHA-256─► PRF KEK ──AES-GCM wrap────────┼──►│ vault key (random,     │
   salt "keycrypt:prf:v1",                                                │   │ AES-256-GCM, 32 B)    │
   info "keycrypt:prf-kek:v1|<userId>|<credentialId>"                     │   └──────────┬────────────┘
                                                                          │              │ encrypts
   (each wrap: fresh 12-byte IV, no AAD; stored as wrappedKey + iv)       │              ▼
                                                                              items, folder names,
                                                                              verification blob,
                                                                              sharing + signing
                                                                              private keys,
                                                                              vault manifest

 sharing (owner → recipient):
   item key (random, per share) ── encrypts ──► { name, secret }               AAD kc:v2-share|…
   ECDH P-256(ephemeral private, recipient public) ─HKDF-SHA-256─► share KEK ─AES-GCM wrap─► item key
     salt "keycrypt:share:v1", info "keycrypt:share-kek:v1|<shareId>|<recipientId>|<ephemeral SPKI>|<recipient SPKI>"
   owner's ECDSA P-256 signing key ── signs ──► the share (see §3), checked by the recipient

 export file:   export password ─Argon2id(fresh salt)─► export key ─AES-GCM─► JSON(payload)
 crypto v1 (read only, upgraded on unlock): vault key = PBKDF2-SHA-256(master password, salt, 600 000)
```

Changing the master password re-wraps the same vault key (items are not re-encrypted: an old master password plus an old wrapped copy still derives it). **Rotating the vault key** (Settings → Vault key, `rotate-vault-key.ts` → `rotateVaultKeyAction`) replaces it: every item, folder name and the sharing private key re-encrypted under a new random key with the same AAD, new master-password and recovery wraps and verifier, passkey-unlock wraps deleted, all in one Serializable transaction that requires the exact current item and folder sets (test vector `rotation`). Using the
recovery key sets a new master password the same way. Account sign-in (Argon2id hash on the
server, optional TOTP, passkeys) is separate from all of this; see
[ADR 0001](adr/0001-account-and-master-password.md) for why there are two passwords.

## 5. Data flows

### Vault setup

```
Browser                                                       Server (VaultMeta)
─────────────────────────────────────────────────────────    ─────────────────────────────
salt = random 16 B
KEK  = Argon2id(master, salt)
vaultKey = random AES-256 (extractable, this flow only)
wrapped  = AES-GCM(KEK, iv1, vaultKey)
recovery = random 16 B → KEK_r = HKDF(recovery, user id)
wrapped_r = AES-GCM(KEK_r, iv2, vaultKey)
verifier  = AES-GCM(vaultKey, iv3, "keycrypt:vault-key-valid:v1")
                               ── setupVaultAction ──►       salt, kdf params, wrapped, iv1,
                                  (after account-password     wrapped_r, iv2, verifier, iv3
                                   confirmation)
recovery key shown once (grouped base32); vault key kept as a non-extractable copy
```

### Unlock

```
getVaultMetaAction ──► salt, kdf params, wrapped key, verifier (ciphertext only)
browser: parseKdfConfig (bounds) → KEK = Argon2id → unwrap → non-extractable vault key
         → decrypt verifier; wrong password = AES-GCM failure, nothing compared on the server
crypto v1 rows: PBKDF2 key, then upgradeVaultAction re-encrypts every item under a new random
vault key (after an account-password confirmation)
```

### Saving and reading an item

```
browser: id = UUID v4 (before encryption)
         ciphertext = AES-GCM(vaultKey, fresh iv, JSON({ name, secret }), AAD kc:v2|user|id|type)
createVaultItemAction({ id, type, ciphertext, iv }) ── server checks id format, uniqueness,
                                                       item cap, session; stores type in plain text
reading: rows (ciphertext, iv, type, favourite, folder id, timestamps) → openItem with the same AAD
```

### Sharing

```
recipient (once): ECDH P-256 key pair; privateKey PKCS#8 → AES-GCM(vaultKey, AAD kc:v2-sharing-key|id)
                  createSharingKeyPairAction(public SPKI, wrapped private) — never replaced
owner: lookupShareRecipientAction(email) → recipient id + public SPKI (opted-in accounts only,
       20 lookups/hour); owner compares the fingerprint (SHA-256 of SPKI) out of band
       sealShare: item key, ephemeral ECDH, HKDF, two AES-GCM operations (see §4)
       shareItemAction(shareId, itemId, recipientId, type, ciphertext, iv, ephemeral SPKI,
                       wrapped key, wrap iv) — owner's own live item; replaces an earlier copy
owner (needs sharing on): signShare with the signing private key (unwrapped with the vault key);
       the server re-verifies the signature, only to keep unverifiable shares out
recipient: listSharedWithMeAction → unwrap private key with the vault key → openShare
           → verifyShareSignature with the owner's signing public key → "Verified sender" or a warning
fingerprints: SHA-256(encryption SPKI ‖ signing SPKI), compared out of band
```

### Vault-key rotation

```
browser: master password → KEK → old vault key (verified with the verifier)
         new vault key (random, extractable for this flow only)
         every item (Trash included) and folder name: open with old key → seal with new key, same AAD
         sharing + signing private keys: decrypt with old → encrypt with new, same AAD
         new master-password wrap (same KEK), NEW recovery key + wrap, new verifier
         vault manifest: opened with the old key, item hashes replaced, sealed under the new key
rotateVaultKeyAction (recent account-password confirmation) ── one Serializable transaction:
         requires the current wrapped key and EXACTLY the current item and folder sets, writes
         everything, deletes every passkey-unlock wrap, commits the manifest; audit vault.key.rotated
other tabs in this browser lock (BroadcastChannel, no key material)
```

### Vault manifest

```
every write (web app, import, extension, rotation):
  browser: current manifest (opened with the vault key) → apply the change → counter + 1
           → AES-GCM(vaultKey, fresh iv, canonical JSON, AAD kc:v2-manifest|user|counter)
  server:  write + manifest in one Serializable transaction, only if stored counter = expected;
           otherwise VAULT_CHANGED_ERROR, and the browser reloads and retries once
every load of the vault list / Trash:
  browser: open the stored manifest; compare item hashes (SHA-256 of iv|ciphertext, 16 bytes),
           type, folder, favourite, Trash state and folder ids with the rows shown; warn on any
           difference; warn if the counter is lower than the highest this browser has seen
every popup load in the extension (extension/src/integrity.ts, through keycrypt/crypto):
  extension: the same check on the logins and authenticator keys it loads (hash, type, Trash
             state, missing or extra); counter kept in the background worker's memory; fetch
             again once before warning
vaults without one: built from the server's rows on the next load (trust on first use)
```

### Shared vaults

```
owner's browser:   shared vault key = random AES-256 (extractable only to seal it)
                   for each member (and the owner): sealShare({ key }, member's ECDH public key,
                     ctx { shareId: vaultId, ownerId, recipientId: member, type SHARED_VAULT_KEY })
                     + signShare with the owner's signing key
                   name  = AES-GCM(vault key, AAD kc:v2-svault-name|vaultId)
createSharedVaultAction / addSharedVaultMemberAction (owner only) ── stores the sealed copies
member's browser:  verifyShareSignature (owner's signing key) BEFORE openShare; unsigned or
                   wrongly signed → the key is not opened; result imported non-extractable
items:             AES-GCM(vault key, AAD kc:v2-svault-item|vaultId|itemId|type), ids from the browser
server:            every query by vaultId AND the session user's membership row; role checks
                   (OWNER: members, roles, delete; EDITOR: items; VIEWER: read); others get "not found"
removing a member: their row and sealed copy are deleted; the vault key is NOT replaced
```

### Encrypted imports

```
Bitwarden "password protected" JSON: decryptBitwardenExport (src/lib/crypto/bitwarden-export.ts)
  KDF from the file, bounds-checked first (PBKDF2 5,000–2,000,000; Argon2id t 2–10,
  m 16–1,024 MiB, p 1–16) → HKDF-Expand to encryption + MAC keys → HMAC check → AES-CBC
KeePass .kdbx: readKdbx (src/lib/crypto/kdbx.ts) wraps kdbxweb 2.1.1 (pinned, loaded on demand),
  which parses and decrypts (AES or ChaCha20, HMAC block checks); KeyCrypt supplies its Argon2
  (hash-wasm), refusing settings outside Argon2d/id v1.3, 8 KiB–1 GiB, t 1–100, p 1–16
both:  everything in the browser; the file password is never sent; entries are then sealed like
       any import (below)
```

### Export and import

```
export: decrypt everything in the browser → payload → Argon2id(export password, fresh salt)
        → AES-GCM → keycrypt-export v2 file (self-describing header); the server only records
        that an export happened (and its format)
import: parse in the browser → validate → seal each item with a fresh id and AAD → batches
        of ciphertext to createVaultItemsBatchAction
```

### Extension

```
extension popup ─master password─► background worker (in memory only, up to 60 min)
GET  /api/ext/vault-meta   (session cookie) → unlock metadata, ciphertext only
GET  /api/ext/items        (session cookie) → item ciphertext rows
POST /api/ext/items        (session cookie, JSON only, refuses web-page origins) → new login,
                            sealed in the extension, with the next vault manifest
GET  /api/ext/manifest     (session cookie) → manifest ciphertext and counter, for that update
                            and for checking every vault load (popup warning on a mismatch)
```

## 6. Formats and test vectors

[`docs/test-vectors.json`](test-vectors.json) fixes every input (password, salt, keys, IVs, ids)
and gives the expected output of each construction:

| Vector              | Construction                                                                                           |
| ------------------- | ------------------------------------------------------------------------------------------------------ |
| `masterPasswordKek` | Argon2id(64 MiB, t=3, p=1, 32 B) → KEK; AES-GCM wrap of the vault key, no AAD                          |
| `verificationBlob`  | AES-GCM of `JSON.stringify("keycrypt:vault-key-valid:v1")` under the vault key, no AAD                 |
| `item`              | AAD string; AES-GCM of `JSON.stringify({ name, secret })`                                              |
| `folder`            | AAD string; AES-GCM of `JSON.stringify({ name })`                                                      |
| `recoveryKey`       | base32 text in groups of four; HKDF-SHA-256 KEK; AES-GCM wrap                                          |
| `passkeyPrf`        | PRF input = SHA-256(label); HKDF-SHA-256 KEK from the PRF output; AES-GCM wrap                         |
| `exportV2`          | Argon2id key from the export password; the complete `keycrypt-export` v2 file                          |
| `sharing`           | ECDH shared secret, HKDF info string, KEK, AAD, ciphertext and wrapped item key, recipient fingerprint |
| `rotation`          | A second vault key under the same KEK; the item re-sealed with the same AAD; the sharing key moved     |
| `shareSignature`    | The exact signed message, a published ECDSA signature, the stored signing key, two-key fingerprint     |
| `manifest`          | Item hash input and output, manifest AAD, canonical plaintext and its AES-GCM ciphertext               |

Encodings: hex for raw bytes, standard base64 with padding for everything KeyCrypt stores, UTF-8
for strings. AES-GCM outputs are `ciphertext || 16-byte tag`. JSON plaintexts are given as the
exact strings that were encrypted (`plaintextJson`), so a reimplementation doesn't depend on key
order.

The vectors come from [`scripts/lib/test-vectors.mjs`](../scripts/lib/test-vectors.mjs), a
reference implementation that imports nothing from `src/` (Web Crypto and hash-wasm only).
[`src/lib/crypto/__tests__/vectors.test.ts`](../src/lib/crypto/__tests__/vectors.test.ts) checks
that the reference still produces the file exactly, and that the app's own code opens every
vector: it unwraps the vault key from the master password, recovery key and PRF output, decrypts
the item, folder and export, checks the AAD strings, opens the share, verifies the share
signature, follows a rotation and opens the manifest. Regenerate with
`node scripts/generate-test-vectors.mjs`; a change to the file means a format change, which
would break existing vaults.

Other fixed-vector tests: SSH fingerprints against `ssh-keygen`
(`src/lib/crypto/__tests__/ssh.test.ts`), TOTP against RFC 6238 (`totp.test.ts`), the
breached-password k-anonymity request (`breach.test.ts`).

## 7. Server, extension API and CSP

**Server actions** (`src/server/*.ts`): every file starts with `"use server"`. Inputs are parsed
with the Zod schemas in `src/schemas/server.ts` before anything else; ciphertext fields are
checked as base64 with length limits (IVs exactly 16 characters, wrapped 256-bit keys exactly 64,
P-256 SPKI exactly 124, and the server also checks the point is on the curve). Integration tests
(`src/server/__tests__/*.integration.test.ts`) cover cross-user access for every action family.

**Extension API** (`src/app/api/ext/*`): the session cookie authenticates; `POST` accepts only
`application/json`, refuses requests whose `Origin` is a web page (CSRF), accepts logins only and
enforces the item cap. The extension's own handling of the key is described in the threat model
("Browser extension").

<a id="csp"></a>**CSP** (`src/proxy.ts`, `buildCsp`), set on every response with a fresh nonce:

```
default-src 'self'
script-src 'self' 'nonce-<random>' 'wasm-unsafe-eval'     ('unsafe-eval' in development only)
style-src 'self' 'unsafe-inline'                          (Tailwind's injected <style>)
img-src 'self' data:;  font-src 'self'
connect-src 'self' https://api.pwnedpasswords.com         (opt-in breach check only)
worker-src 'self';  manifest-src 'self';  object-src 'none'
base-uri 'self';  form-action 'self';  frame-ancestors 'none'
```

`src/proxy.ts` also sets HSTS in production; `next.config.ts` adds `X-Frame-Options: DENY`,
`X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin` and a
`Permissions-Policy`. `e2e/security-headers.spec.ts` asserts the CSP (nonce present, no
`'unsafe-inline'` or `'unsafe-eval'` in `script-src`, `connect-src` exactly as above) and HSTS
against a production build. `'wasm-unsafe-eval'` allows WebAssembly compilation (Argon2id) only,
not `eval()`.

## 8. Known limitations

Accepted and documented in the threat model's
[Attacks not covered](threat-model.md#attacks-not-covered); not findings on their own:

- **Malicious JavaScript from the server** (or the build pipeline or a dependency) can read
  everything the next time a user unlocks. [Published build hashes](verifying-builds.md) narrow
  this but can't remove it.
- **Vault manifest limits** ([ADR 0003](adr/0003-vault-integrity.md); test vector `manifest`):
  rolled-back, hidden and changed items are detected and shown, not prevented; trust on first use
  for older vaults; whole-vault rollback only caught by a browser that saw a newer counter;
  timestamps, shares and the activity log aren't covered. The extension checks the items it loads
  (logins and authenticator keys, not folders or favourites) and remembers counters only while its
  background worker runs (`extension/src/integrity.ts`).
- **Shared items**: the server chooses which public key it returns for an email; only an
  out-of-band fingerprint comparison rules out substitution. Revoking can't take back what the
  recipient already saw.
- **Share senders**: shares are signed (ECDSA P-256 over the AAD, the ciphertext hash, the IVs,
  the wrapped key and the ephemeral key; test vector `shareSignature`), so a forged or changed
  share shows as "Unverified sender". A stripped signature looks like a share from before signed
  shares, and a substituted signing key is only caught by comparing fingerprints out of band.
- **Sign-in lockout with many IPs**: one IP can't lock an account (it adds at most 20 attempts an
  hour to the 100-per-hour per-email ceiling), but five or more addresses together can block that
  user's password sign-in (passkey sign-in still works).
- **Rotation doesn't reach old copies**: an old master password or recovery key plus an old
  wrapped copy (backup, offline copy, leaked `VaultMeta` row) still derives the old key and opens
  what that copy holds. Rotation protects what is written afterwards; offline copies on other
  devices and an unlocked extension keep the old key until they reload or lock.
- **Metadata**: item types, counts, sizes, timestamps, folder membership, who shares with whom
  and the activity log (IP, browser) are visible to the server.
- **Compromised device, phishing, weak master passwords, side channels in the browser.**
- **Shared vaults** ([ADR 0005](adr/0005-shared-vaults-and-emergency-access.md)): removing a member
  doesn't replace the vault key, so a removed member who kept it could read ciphertext a malicious
  server later gives them; shared vaults aren't in the vault manifest, so withheld or rolled-back
  shared items aren't detected; roles are enforced by the server only (an editor's or viewer's
  browser holds the same key).
- **Encrypted imports**: KDBX parsing and decryption is third-party code (`kdbxweb`) outside the
  size budget, run on untrusted files; Bitwarden "account restricted" exports aren't supported.
  Once decrypted, imported data is as safe as the rest of the vault.
- **Servers without email delivery**: when SMTP isn't configured, new accounts are marked verified
  at sign-up (nobody proves they own the address) and "Forgot password?" is turned off, so a
  forgotten account password can't be reset by email. The vault is unaffected: its master
  password and recovery key are separate.
- **The account password reaches the server** (TLS) at sign-in and is stored as an Argon2id hash;
  it is a different secret from the master password, which the setup form enforces only for exact
  equality.

## 9. Suggested questions

- Is any key, PRF output or plaintext reachable from a server action argument, a log line, the
  audit log, an error message, IndexedDB or the service-worker cache?
- Can a server response make the browser accept data it shouldn't: a ciphertext from another row,
  user or type; out-of-range KDF parameters; a substituted wrapped key that unwraps to a
  different key; a share that opens under the wrong context?
- Are the HKDF salt/info labels and AAD prefixes really disjoint across uses?
- Does every server action scope every query by the session user, including the transactions in
  `vault-unlock-key-actions.ts` and `sharing-actions.ts`?
- Are the extractable vault-key copies (`unwrapVaultKey(..., { extractable: true })`) always
  short-lived and never stored?
- Is the CSP enough to stop script injection given the app's markup, and is `'unsafe-inline'`
  in `style-src` exploitable?
- Does the v1→v2 upgrade, the master-password change or the recovery flow ever leave a vault with
  a wrapped key that no longer matches its items?
- Rotation: can any ciphertext written after a rotation be opened with the old key, an old
  recovery key, an old passkey-unlock wrap or an old offline copy? Can a stale tab or the
  extension write under the old key, and is that caught?
- Signed shares: is the signed message unambiguous and does it cover everything the recipient
  decrypts? Can a server make a share it created, or changed, show as "Verified sender" without
  substituting the owner's signing key?
- Vault manifest: can the server hide, roll back or change an item, or reorder writes, without a
  warning on the next load (outside the limits in ADR 0003)? Is the counter check race-free? Does
  the extension's check (`extension/src/integrity.ts`) miss anything the web app's catches for the
  item types it loads?
- Shared vaults: can a server give a member a key of its own, or a key bound to another vault or
  member, without the signature check failing? Can an editor or viewer reach another vault, or an
  action their role doesn't allow, through any server action?
- Encrypted imports: can a crafted Bitwarden export or KDBX file get past the KDF bounds, exhaust
  memory or CPU, or make the browser trust data that failed its MAC?
- Servers without email: does any path still trust an unverified address, or reveal which accounts
  exist through the sign-up or reset responses?
