# ADR 0006: One password or two (revisiting ADR 0001)

- **Status:** Proposed. To be decided after launch feedback, see [What decides it](#what-decides-it)
- **Date:** 2026-12-10
- **Revisits:** [ADR 0001](0001-account-and-master-password.md) (Accepted: keep two passwords)
- **Scope:** sign-in (`src/lib/authorize-credentials.ts`, `src/lib/authorize-passkey.ts`,
  `src/features/auth/sign-in-form.tsx`), re-authentication (`src/lib/reauth.ts`,
  `ConfirmPasswordDialog`), password reset, vault setup and unlock, and key derivation
  (`src/lib/crypto/kdf.ts`, `src/lib/crypto/key-wrapping.ts`)

## Context

ADR 0001 kept two passwords: an **account password** that the server hashes and can reset by
email, and a **master password** that never leaves the browser and derives the key-encryption key
(KEK) for the vault key. It named two triggers for coming back: near-universal WebAuthn PRF
support, or evidence that the two passwords cause drop-off or lockouts.

KeyCrypt is about to launch publicly (v0.5.1), so we'll soon have the first feedback from people
who aren't the maintainer. This ADR prepares the decision so it can be made on that evidence,
instead of on taste. It doesn't change anything yet.

Two things have changed since ADR 0001:

- **Passkeys go further.** Vault setup now ends by offering a passkey that signs in and, with PRF,
  unlocks (`src/features/vault/passkey-unlock.ts`). A user with a PRF passkey never types either
  password day to day.
- **The crypto core is frozen** until the independent audit report is published
  ([ADR 0002 addendum](0002-product-direction.md#addendum-2026-12-07-crypto-feature-freeze-until-the-audit)).
  Any option that adds key derivation or new labels to `src/lib/crypto` can't be built before
  then, whatever we decide.

## Options

### (a) Keep two passwords

Today's scheme, with the explanations already in place (`why-two-passwords.tsx`).

### (b) One password, with separate derived authentication and encryption keys

The browser stretches the one password with Argon2id (as today), then derives two independent keys
from the result with HKDF-SHA-256 under different labels: an **encryption key** (the KEK that wraps
the vault key) and an **authentication key** that is sent to the server instead of a password.
The server stores an Argon2id hash of the authentication key. Knowing the authentication key
reveals nothing about the KEK. ADR 0001 §(b) has the full sketch (`prelogin` endpoint, crypto v3,
`User.authScheme`, the migration action). This is the scheme Bitwarden uses.

### (c) Passkey-first

Make a passkey the main way in, for both sign-in and (with PRF) unlock. Passwords become
fallbacks. Later, an account that has at least two passkeys could drop its account password, with
email reset setting a new one. The master password stays, because it is the only portable unlock.

(c) isn't exclusive: it can sit on top of (a) or (b). The real choice is (a)+(c) or (b)+(c).

## Security trade-offs against the threat model

Attackers are numbered as in [docs/threat-model.md](../threat-model.md#attackers).

| Attacker                                   | (a) Two passwords (today)                                                                                                                                                                       | (b) One password, derived keys                                                                                                                                                                                                                                                                                             | (c) Passkey-first (on top of a or b)                                                                                    |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| 1. Database or backup thief                | Offline guessing of the master password costs one Argon2id (64 MiB) per guess against the verification blob. The account-password hash is a separate, weaker target that gives only ciphertext. | Same cost per guess against the verification blob. The stored hash of the authentication key costs a client Argon2id **plus** a server Argon2id per guess, so it isn't a cheaper route. One fewer secret to steal.                                                                                                         | Unchanged. Passkey public keys are useless offline.                                                                     |
| 2. Passive operator                        | Sees the **account password in plain text** on every password sign-in and re-auth. If a user picked a master password close to it (only an exact match is rejected), that's a head start.       | **Never sees any password.** The authentication key is useless for decryption. This is the main security gain.                                                                                                                                                                                                             | Sees no password when the passkey is used. Still sees the account password whenever someone falls back to it under (a). |
| 3. Network attacker                        | TLS. Same as today.                                                                                                                                                                             | TLS. Same.                                                                                                                                                                                                                                                                                                                 | Same.                                                                                                                   |
| 4. Online attacker (guessing)              | Guessing the account password gets ciphertext only. The vault still needs the master password.                                                                                                  | **Worse.** A successful online guess (or a credential-stuffed reused password) opens the account **and** the vault, since the same password unlocks it. Rate limits and optional TOTP still apply. `prelogin` adds an email-enumeration surface; it must return made-up parameters for unknown emails and be rate limited. | Better. Passkey sign-in can't be guessed or stuffed.                                                                    |
| 4. Online attacker (stolen session)        | The vault still needs the master password; destructive actions need the account password.                                                                                                       | The vault still needs the password. Re-auth needs the derived authentication key, so each confirmation runs Argon2id in the browser (about 0.2–1 s).                                                                                                                                                                       | Re-auth by passkey is possible later.                                                                                   |
| Phishing (not covered today)               | A look-alike page has to collect **both** passwords to get account and vault; in practice it can ask for both.                                                                                  | One phished password is everything (account and vault), unless TOTP or a passkey blocks the remote sign-in.                                                                                                                                                                                                                | **The only option that resists phishing**, and only when the user signs in with the passkey and unlocks with PRF.       |
| 6. Malicious server JavaScript             | Not covered: it can capture both passwords.                                                                                                                                                     | Not covered: it can capture the one password.                                                                                                                                                                                                                                                                              | Not covered: it can capture decrypted data after a PRF unlock.                                                          |
| Forgetting (availability, not an attacker) | Forgotten account password: reset by email, no data lost. Forgotten master password: the recovery key, or the vault is lost.                                                                    | **Forgotten password: the recovery key, or the account and vault are lost.** An email reset can only start over with an empty vault.                                                                                                                                                                                       | Losing every passkey falls back to the passwords, so they can't be removed entirely.                                    |

In short: (b) removes the one plaintext secret the server sees today (attacker 2) and the burden
of two passwords, but it makes a single guessed, reused or phished password fatal, and it turns
"forgot password" into data loss for anyone without their recovery key. (c) is the only option that
helps against phishing, but it depends on PRF support, which still varies by browser, platform
authenticator and security key.

## Migration cost for existing vaults

### (a) Keep two passwords

None.

### (b) One password, derived keys

High. It needs, at least:

- **Crypto v3, after the audit.** Today `deriveKek` turns the Argon2id output straight into a
  non-extractable AES key (`argon2idAesKey` in `src/lib/crypto/kdf.ts`). v3 needs the raw output as
  HKDF input for two labelled keys: a new KDF shape, new labels, new test vectors and budget lines.
  That's exactly what the freeze rules out, so it waits for the report and then needs its own
  review.
- **Three unlock paths for a while.** v1 vaults (PBKDF2) still upgrade on unlock, v2 stays until
  every vault has moved, and v3 is new. The upgrade can only run in the user's browser, because
  the server can't derive anything. Vaults whose owners never come back stay on two passwords
  indefinitely, so `authorize()` must branch on a new `User.authScheme` for good.
- **A per-user switch the user chooses.** On sign-in and unlock, the browser computes the
  authentication key and calls a new action (with `requireRecentReauth`) that replaces
  `passwordHash` and sets `authScheme = "derived"`. After that, the old account password stops
  working, and every session, the extension and other devices must sign in again (`tokenVersion`).
  Users who reused their master password elsewhere don't gain anything, but they are the ones
  exposed by the online-guessing row above.
- **A `prelogin(email)` endpoint** with made-up parameters for unknown emails
  (HMAC(server secret, email)), rate limited like sign-in, and its own tests for enumeration.
- **Every place that sends the account password changes**: the sign-in form (derive before
  `signIn("credentials")`), `ConfirmPasswordDialog` and every `requireRecentReauth` caller, email
  change, account deletion, plain CSV export, and the admin pages.
- **Changing the master password also replaces the account credential.** Re-wrapping the vault
  key and replacing the hash must happen in one transaction, or a crash between them locks the
  user out.
- **Password reset becomes two flows**: "use your recovery key" (email verification plus the
  recovery key, which then becomes the only lossless way back) or "start over" (delete the vault).
  The UI, the docs, the [account-compromise runbook](../runbooks/account-compromise.md) and the
  threat model all change.
- **Tests**: unit tests and vectors for v3, integration tests for both auth schemes and the
  switch, and e2e for sign-in, re-auth, reset, recovery and the extension.

### (c) Passkey-first

Low to medium, and no new cryptography. Sign-in passkeys and PRF unlock are built. The remaining
steps are interface and account work: offer the passkey before the passwords at sign-in, make
passkey re-authentication count for `requireRecentReauth`, and (later) allow an account without an
account password (`User.passwordHash` is already nullable for OAuth accounts), with email reset as
the way back. Existing vaults don't change. The vault keeps its master-password wrap, and PRF wraps
stay as they are.

## What decides it

KeyCrypt has no telemetry and won't add any for this. The evidence comes from what users say and
from aggregate counts an operator can already see in their own database:

1. **Feedback in [Discussions](https://github.com/kanishksharma04/KeyCrypt/discussions) and
   issues** after launch, specifically:
   - People who don't understand why there are two passwords, or who stop at vault setup;
   - Lockouts: "I reset my password but can't open my vault", or a forgotten master password with
     no recovery key;
   - Requests to sign in with one password, compared with requests to keep a forgotten password
     from costing the account.
2. **Drop-off between sign-up and vault setup:** accounts with an `auth.signup` audit entry but no
   `VaultMeta` after a week, on the hosted demo and on any self-hosted instance whose operator
   shares the count.
3. **Recovery use:** how often `vault.recovery.used` appears compared with new vaults.
4. **Passkey uptake:** the share of active vaults with a `VaultUnlockKey` (PRF unlock), and which
   browsers fail to enroll one (reported in feedback).

Password resets aren't in the audit log today, so they can't be counted yet. Adding an
`auth.password.reset` entry, with no secret content, would help here.

How the evidence would point:

- If the two passwords are a leading reason people give up or get locked out, **and** passkey
  uptake is low because PRF isn't available to them, choose **(b)** and build it after the audit,
  keeping (c).
- If passkey uptake is good and complaints are mostly about the first setup, choose **(a) + (c)**:
  put passkeys first and leave the passwords alone.
- If users value that a forgotten account password costs nothing more than they dislike the second
  password, keep **(a)**.

## Decision

None yet. This ADR stays **Proposed** until there are at least a few weeks of launch feedback,
and then records the choice and the evidence. If it is (b), the work starts only after the audit
report, with its own ADR for crypto v3.

## Consequences

- Nothing changes in the code, the threat model or the docs now. ADR 0001 stays in force.
- When the decision is made, update ADR 0001's status ("Superseded by ADR 0006" if (b) is chosen)
  and, for (b) or the account-without-password part of (c), the threat model, README's security
  table and the landing page's "What the server can see today" note.
