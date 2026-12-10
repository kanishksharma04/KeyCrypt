# ADR 0001: How the account password and the master password relate

- **Status:** Accepted. Being revisited in [ADR 0006](0006-one-password-or-two.md) (Proposed)
- **Date:** 2026-11-12
- **Scope:** sign-in (`src/lib/authorize-credentials.ts`, `src/lib/password.ts`) and vault key
  derivation (`src/lib/crypto/kdf.ts`, `src/lib/crypto/key-wrapping.ts`)

## Context

KeyCrypt asks every user for two passwords:

1. The **account password** signs in. The browser sends it to the server over TLS on sign-up,
   sign-in, password reset and re-authentication (`requireRecentReauth`). The server stores only
   an Argon2id hash (`@node-rs/argon2`, memoryCost 19456, timeCost 2). If it is forgotten, it can
   be reset by email; the reset bumps `User.tokenVersion` and ends every session.
2. The **master password** never leaves the browser. Argon2id (64 MiB, t=3, p=1, `hash-wasm` in a
   worker) turns it and a per-vault salt into a key-encryption key (KEK), and the KEK unwraps the
   random vault key (crypto v2). The server can't check it or reset it. Only the recovery key
   (HKDF-SHA-256, bound to the user id) can replace it.

The split exists because the server **must not** be able to decrypt the vault. Using one password
for both would hand the server the vault secret on every sign-in. The setup form already rejects a
master password equal to the account password (`isSameAsAccountPassword`, compared in the browser
only).

The cost is real:

- Two passwords to remember, and users don't understand why there are two.
- A common mistake is to reuse one password with a small change. That only works against the
  exact-match check.
- Resetting the account password by email "works" but leaves a vault the user still can't open.
  That reads like a bug.

Since then, passkeys can sign in (`authorize-passkey.ts`, counts as both factors) and, with the
WebAuthn PRF extension, unlock the vault (`derivePrfKek`, `VaultUnlockKey`). For a user with a
PRF-capable passkey, the everyday flow already needs no typed password.

## Options

### (a) Keep two passwords and explain them better

Leave the scheme as it is. Explain the difference where users meet it: sign-up, vault setup and
unlock. Keep steering people toward passkeys for both steps.

- **For:** no change to authentication, migrations or the threat model. Account reset by email
  keeps working, and so do TOTP, passkeys, the extension (session cookie) and the offline vault. A
  forgotten account password never costs the vault.
- **Against:** the two-password burden stays for anyone without a PRF passkey. The server still
  briefly sees a plaintext password (the account password) on every password sign-in, so a
  compromised server can still harvest account passwords. It can't harvest master passwords.

### (b) Derive the sign-in credential from the master password (Bitwarden-style)

One password. The browser derives everything from it, and the server never sees it:

```
stretched   = Argon2id(masterPassword, vaultSalt, kdfParams)    // as today, but kept as raw bits
kekBits     = HKDF-SHA-256(stretched, salt="keycrypt:kek:v3",  info="kek|"  + userId)
authHash    = HKDF-SHA-256(stretched, salt="keycrypt:auth:v1", info="auth|" + userId)
server keeps: Argon2id(authHash) as the account credential (the existing @node-rs/argon2 hash)
```

`authHash` and the KEK are separate HKDF outputs, so knowing `authHash` reveals nothing about the
KEK. Brute-forcing a stolen `authHash` costs a full client-side Argon2id per guess.

What it takes:

- **Pre-login KDF lookup.** The browser needs the salt and KDF params before it can sign in, so
  there must be a `prelogin(email)` endpoint. To avoid revealing which emails have accounts, it
  returns made-up params for unknown emails: a salt from HMAC(server secret, normalized email) and
  the default KDF params. Bitwarden does the same. It must be rate limited like sign-in.
- **Crypto v3.** `deriveKek` today returns a non-extractable AES key straight from Argon2id
  (`argon2idAesKey`). v3 needs the raw Argon2id output as HKDF key material. That means a new
  `cryptoVersion`, an upgrade on unlock (re-wrap the vault key under the v3 KEK; items are
  untouched), and keeping v2 unlock working until every vault has moved.
- **Migration path.** On the next sign-in with the account password, the user also unlocks with
  the master password. Then the browser computes `authHash` and calls a new
  `adoptDerivedAuthAction`, which needs `requireRecentReauth`. That action replaces `passwordHash`
  with Argon2id(`authHash`) and sets `User.authScheme = "derived"`. `authorize()` branches on
  `authScheme`. Unmigrated users keep both passwords until they migrate, because the server can't
  migrate them on its own. The old account password stops working at that point, and the
  extension and other devices must sign in again (bump `tokenVersion`).
- **Changing the master password** changes `authHash` too. Re-wrapping the vault key and replacing
  the account hash must happen in one server transaction, or a crash in between leaves the user
  locked out.
- **Account password reset would wipe the vault.** A reset email can't restore a secret the server
  never had. "Forgot password" becomes one of two things:
  1. **Use your recovery key.** Email verification plus the recovery key unwraps the vault key
     (`recoveryWrappedKey`). The user picks a new master password, and a new `authHash` and KEK
     follow. The recovery key changes role: today it is a vault-only fallback, and it would become
     the only way back into the account without losing data. Its HKDF labels stay separate from
     the new `auth`/`kek` labels.
  2. **Start over.** Email verification deletes the vault, the folders and the unlock keys, and
     the user sets a new password. The UI has to say plainly that the data is gone.
- **Passkeys and TOTP** are unchanged. A passkey sign-in plus PRF unlock never touches `authHash`.

- **For:** one password. The server never sees any plaintext password, so a compromised server
  can't harvest them. Sign-in and unlock can happen in one step.
- **Against:** a large, risky change touching `authorize()`, rate limiting, a new
  enumeration-sensitive endpoint, two crypto versions in parallel, the extension and every
  re-auth dialog. Forgetting the one password now loses the account as well as the vault, unless
  the user kept the recovery key. Most users today don't expect "forgot password" to delete
  everything, so support load and data loss would rise. A phished master password now opens both
  the account and the vault, although TOTP or a passkey as a second factor still blocks a remote
  sign-in.

### (c) Passkey-first

Make a passkey the main way in: sign in with it, then unlock with PRF. Passwords become fallbacks.
The master password stays, because PRF availability varies by device and the master password is
the only portable unlock. The account password could later become optional for users with two or
more passkeys.

- **For:** the best everyday experience, and phishing-resistant. Most of it is already built (p21,
  p22).
- **Against:** PRF isn't universal yet. Support varies by browser, OS, password manager and
  security key (hmac-secret), and the "use a phone" cross-device flow often can't return PRF. Lose
  every passkey and you're back to the passwords, so they can't be removed. On its own this isn't
  a replacement for (a) or (b). It sits on top of either.

## Decision

**(a) Keep two passwords, explain them better, and keep making passkeys (c) the comfortable
path.** Don't change the authentication scheme now.

Reasons:

1. **Risk versus benefit.** (b) rewrites authentication and key derivation together, for a
   small project with no staged rollout. A bug there either locks users out
   or weakens the zero-knowledge property, which is the product's core promise.
2. **Failure modes are kinder.** With two passwords, forgetting the account password costs nothing
   and forgetting the master password costs the vault only if the recovery key is also lost. With
   (b), one forgotten password plus a lost recovery key costs everything.
3. **Passkeys already fix the everyday problem.** A user with a PRF passkey signs in and unlocks
   with no typed password today, without any change to how passwords work.
4. **(b) stays open.** Nothing in (a) blocks a later move to derived authentication. The design
   above is the starting point if usage shows the two-password burden is still the main
   complaint.

## Consequences

- Sign-up, vault setup and unlock each show a short "Why two passwords?" explanation
  (`src/components/shared/why-two-passwords.tsx`). There is no change to authentication,
  storage or the threat model.
- The setup form keeps rejecting a master password equal to the account password.
- Revisit if: PRF support is near-universal across target browsers and security keys (then
  consider dropping the account password for passkey users, per (c)), or if user research shows
  the two passwords are a leading cause of drop-off or lockout (then revisit (b)).
