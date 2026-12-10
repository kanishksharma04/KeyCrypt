# ADR 0007: An exit plan for the Auth.js beta

- **Status:** Accepted (stay pinned for now; act on the triggers below)
- **Date:** 2026-12-10
- **Decided by:** the maintainer
- **Scope:** `src/lib/auth.ts`, `src/lib/auth.config.ts`, `src/lib/authorize-credentials.ts`,
  `src/lib/authorize-passkey.ts`, `src/lib/session-version.ts`, `src/lib/session-guard.ts`,
  `src/proxy.ts`, `src/types/next-auth.d.ts`, the sign-in and sign-out components, the extension's
  session-cookie listener, and the `Account`, `Session` and `VerificationToken` tables

## Context

### What KeyCrypt runs

Pinned exactly, as [CLAUDE.md](../../CLAUDE.md#dependencies) requires:

| Package                | Version         | Notes                                                                                                                      |
| ---------------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `next-auth`            | `5.0.0-beta.32` | Auth.js v5, still a beta. beta.32 fixes GHSA-8fpg-xm3f-6cx3, GHSA-7rqj-j65f-68wh, GHSA-xmf8-cvqr-rfgj, GHSA-x445-f3h2-j279 |
| `@auth/core`           | `0.41.3`        | Pulled in by `next-auth`                                                                                                   |
| `@auth/prisma-adapter` | `2.11.3`        | Typed against `@prisma/client`; cast in `src/lib/auth.ts` for Prisma 7's generated client                                  |

`next-auth@5.0.0-beta.32` declares `next` `^14.0.0-0 || ^15.0.0 || ^16.0.0` as a peer
dependency (from its `package.json`); KeyCrypt runs Next 16.4.6.

### What KeyCrypt uses it for

Less than it looks:

- **Two Credentials providers**: `credentials` (email, password, optional TOTP;
  `authorizeCredentials`) and `passkey` (a WebAuthn assertion verified with
  `@simplewebauthn/server`; `authorizePasskey`). Both `authorize()` functions are KeyCrypt's own
  code; Auth.js only calls them and issues the session.
- **JWT sessions** (required by Credentials): 7-day `maxAge`, the user id in `sub`, plus
  `tokenVersion` and `verCheckedAt`. `checkTokenVersion` (`src/lib/session-version.ts`) re-reads
  `User.tokenVersion` and `disabledAt` at most every 60 s in the `jwt` callback, which is how "sign
  out of all devices", password reset and disabling an account revoke sessions.
- **The proxy** (`src/proxy.ts`) uses the edge-safe config only to decode the session cookie; it
  never signs anyone in. It fails closed on Auth.js's error object (`hasSession`).
- **The app's `auth()`** is a KeyCrypt wrapper (`src/lib/auth.ts` → `signedInOrNull`), so the 28
  files that call `await auth()` (every server action, route handler and protected page) depend
  on its return type, not on Auth.js.
- **Client calls**: `signIn("credentials" | "passkey")` and `signOut()` from `next-auth/react` in
  four components. The sign-in form reads `result.error`/`result.code` because both outcomes
  return `ok: true`.
- **The Prisma adapter** is configured but barely used: there are no OAuth or email providers, so
  `Account` and `Session` stay empty (JWT strategy). `VerificationToken` is used by KeyCrypt's
  own `src/lib/tokens.ts` for email verification, reset and email-change links, not by Auth.js.
  `Authenticator` is KeyCrypt's passkey table, read by `src/lib/webauthn.ts`.
- **The extension** watches the `authjs.session-token` cookie (`extension/src/background.ts`) to
  drop its unlocked key when the user signs out.

In all, 13 application files (one of them only in a comment) and 5 test files or test helpers
mention `next-auth` or `@auth/*`.

### Auth.js's maintenance status (checked 10 December 2026, primary sources)

1. **Auth.js is now maintained by the Better Auth team.** The Auth.js team's announcement, by its
   lead maintainer, on 26 September 2025: "Auth.js (formerly NextAuth.js) will now be maintained by
   the Better Auth team", and "If you're using Auth.js today, you can keep using it—maintenance will
   continue for security and urgent issues. If you're starting something new (or planning a
   refresh), we recommend Better Auth"
   ([nextauthjs/next-auth discussion #13252](https://github.com/nextauthjs/next-auth/discussions/13252)).
   It also says: "our pace slowed over the past year. Maintainers moved roles, time was tight, and
   the surface area outgrew what we could responsibly support."
2. **Better Auth's own post** (22 September 2025): "we'll keep addressing security patches and
   urgent issues as they come up", and "we strongly recommend new projects to start with Better Auth
   unless there are some very specific feature gaps (most notably stateless session management
   without a database)". It gives no end date and says nothing about v5 becoming stable
   ([better-auth.com/blog/authjs-joins-better-auth](https://better-auth.com/blog/authjs-joins-better-auth)).
3. **The repository README** carries the same notice: "Auth js is now part of Better Auth. We
   recommend new projects to start with Better Auth…"
   ([github.com/nextauthjs/next-auth](https://github.com/nextauthjs/next-auth)). The repository isn't
   archived.
4. **Releases.** `next-auth@5.0.0-beta.31` on 14 April 2026 and `beta.32` on 20 July 2026, together
   with `next-auth@4.24.15` and the adapters
   ([releases](https://github.com/nextauthjs/next-auth/releases)). On npm, `latest` is still
   `4.24.15` and `beta` is `5.0.0-beta.32`; v5 has never had a stable release
   (`npm view next-auth dist-tags`).
5. **Activity.** The last commit on `main` is from 22 July 2026 (a security-policy update); nothing
   since, about five months
   ([commits](https://github.com/nextauthjs/next-auth/commits/main)).
6. **Security handling still works.** Four advisories were published with beta.32 on 20 July 2026,
   including two rated high (GHSA-7rqj-j65f-68wh, GHSA-xmf8-cvqr-rfgj), and the security policy now
   routes reports to `security@better-auth.com`, promising a response within 72 hours and public
   disclosure after 90 days without a fix
   ([advisories](https://github.com/nextauthjs/next-auth/security/advisories),
   [policy change a1a16a5](https://github.com/nextauthjs/next-auth/commit/a1a16a5)).

So: Auth.js v5 is in **security-only maintenance**, as a beta that will likely never be
"released". Patches still arrive, slowly and in batches. Its maintainers recommend Better Auth for
new work.

## Options

### (a) Stay pinned

Keep `next-auth@5.0.0-beta.32` pinned exactly, take security releases after checking them by hand
(CLAUDE.md's sign-in checklist), and keep KeyCrypt's own code (`authorize*`, `session-version`,
`session-guard`, the proxy's fail-closed check) doing the security work.

- **Cost now:** none.
- **Risk:** a vulnerability in the parts KeyCrypt uses (JWT encoding, cookies, the callback and
  CSRF handling on `/api/auth`) that isn't patched in time; a Next.js major outside the peer range;
  the beta's quirks (`ok: true` on failure, the error-object fail-open) staying with us.

### (b) Move to another library (Better Auth)

The library Auth.js's maintainers recommend. From its documentation:

- Four core tables, `user`, `session`, `account`, `verification`, and the password hash lives in
  `account` (`providerId: "credential"`), not on the user
  ([NextAuth migration guide](https://www.better-auth.com/docs/guides/next-auth-migration-guide),
  [email and password](https://www.better-auth.com/docs/authentication/email-password)).
- Sessions are stored in the database by default, with `revokeSessions()` and revocation on
  password reset; a cookie cache can keep revoked sessions alive until it expires; a stateless
  mode exists but "you can't invalidate session easily"
  ([session management](https://www.better-auth.com/docs/concepts/session-management)).
- The default password hash is scrypt, but `emailAndPassword.password: { hash, verify }` can be
  supplied, with an `@node-rs/argon2` example (email and password page above).
- A passkey plugin (`@better-auth/passkey`, built on SimpleWebAuthn) with its own `passkey` table
  ([passkey plugin](https://www.better-auth.com/docs/plugins/passkey)).

Migration cost for KeyCrypt:

| Piece                 | Work                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Credentials provider  | Use Better Auth's email-and-password sign-in with a custom `verify` that calls `src/lib/password.ts`, so existing Argon2id hashes keep working. Move each `User.passwordHash` into an `account` row (a Prisma migration). Re-create what `authorizeCredentials` does around it, as hooks: per-IP and per-email rate limits, timing equalisation, email-verified, `disabledAt`, the TOTP step (Better Auth's own two-factor plugin stores secrets differently, so keep KeyCrypt's `two-factor.ts`). |
| Passkey provider      | Either adopt the plugin and migrate `Authenticator` rows into `passkey` (and the PRF `VaultUnlockKey` links, which reference the credential), or keep `authorizePasskey` as a custom endpoint that creates a Better Auth session. The PRF unlock (`passkey-unlock.ts`) must keep working either way.                                                                                                                                                                                               |
| JWT with tokenVersion | Replaced by database sessions: revocation becomes "delete the user's session rows", and `tokenVersion` can go. The proxy, which runs without Prisma, can then only check that a cookie exists; the real check stays in `auth()`. Every existing session ends at the switch.                                                                                                                                                                                                                        |
| Prisma adapter        | Better Auth's Prisma adapter and schema (`user`, `session`, `account`, `verification`, `passkey`) next to KeyCrypt's tables, with a data migration. `VerificationToken` is KeyCrypt's own and can stay.                                                                                                                                                                                                                                                                                            |
| Everything else       | The `auth()` wrapper keeps the 28 call sites unchanged. Change the four client components, the sign-in form's error handling, the extension's cookie name (and ship an extension release), the integration helpers (`signInAs`), and the e2e suites. Update the threat model ("Sessions") and the README's security table.                                                                                                                                                                         |

Estimate: **large** (two to three weeks of focused work for one maintainer, mostly tests and data
migration), a new dependency tree in the most security-sensitive path, and a library whose own
maintainers recommend it but which an auditor would have to look at afresh.

### (c) Own a minimal session layer

KeyCrypt already owns every security decision in sign-in. What Auth.js adds is a route handler
that calls `authorize()`, a session cookie, its encoding, CSRF on its POST routes, and the client
helpers. Replace those with a small layer on parts KeyCrypt already has:

- **Opaque database sessions.** On sign-in, `randomBytes(32)` (as in `src/lib/tokens.ts`) becomes
  the cookie value (`__Host-kc.session`, `HttpOnly`, `Secure`, `SameSite=Lax`, 7 days). The
  existing `Session` table stores a SHA-256 hash of it with `userId` and `expires`. `auth()` looks it
  up (cached per request), checks `disabledAt`, and returns the same `SignedInSession`.
- **Revocation** deletes rows: "sign out of all devices", password reset and disabling an
  account delete the user's sessions. `tokenVersion` and the 60-second window go away; a revoked
  session ends on its next request instead of up to a minute later.
- **Sign-in** becomes two server actions (or route handlers) that call the existing
  `authorizeCredentials` and `authorizePasskey` unchanged and then create the session. Next.js
  server actions already check the `Origin` header; route handlers need the same check.
- **The proxy** only checks that the cookie is present (it can't query the database at the edge),
  which is what it effectively relies on now: revocation is already checked in `auth()`.
- **Sign-out** deletes the row and the cookie. The client helpers become plain calls to those
  actions.
- **No new cryptography**: the server already makes random tokens with `randomBytes`
  (`src/lib/tokens.ts`) and hashes secrets with SHA-256 before comparing them (`src/lib/cron-auth.ts`,
  `src/lib/signups.ts`), both from `node:crypto`. A session token needs nothing else. If review
  decides the session-token hash belongs in `src/lib/crypto` instead (CLAUDE.md rule 1), it is a
  few lines that the crypto freeze would hold back until the audit report. No new dependency
  either.

Migration cost:

| Piece                 | Work                                                                                                                                                                                                                        |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Credentials provider  | None in `authorizeCredentials`; a new action around it. The sign-in form calls the action and reads typed errors instead of Auth.js's `result.code`.                                                                        |
| Passkey provider      | None in `authorizePasskey`; a second action. The passkey button calls it.                                                                                                                                                   |
| JWT with tokenVersion | Replaced by database sessions (above). Remove `session-version.ts`'s JWT check, keep `revokeAllSessions` with a new body. Everyone signs in again once, at the switch.                                                      |
| Prisma adapter        | Removed. `Account` (unused) can be dropped later; `Session` gets a `tokenHash` column (migration); `VerificationToken` stays.                                                                                               |
| Everything else       | `auth()` keeps its signature. Four components, the proxy, `next-auth.d.ts` (deleted), the integration helpers, the extension's cookie name (extension release), e2e suites, the threat model's "Sessions" entry and README. |

Estimate: **medium** (about a week), roughly 200–300 lines of KeyCrypt code replacing a
dependency, all of it inside the audit's server scope.

## Decision

**(a) Stay pinned for now, and prepare (c) as the exit.**

- Auth.js still ships security fixes (four advisories in July 2026), and a rushed migration of
  sign-in during the audit's scoping would move the code the auditors are about to read.
- When a trigger below fires, **(c)** is the planned exit: KeyCrypt already owns the
  authorization logic, (c) adds no dependency and no cryptography, and it removes the beta's
  surprises. (b) is the fallback if KeyCrypt later wants features it would otherwise have to build
  (OAuth sign-in, organisation management).
- Avoid deepening the dependency meanwhile: no new Auth.js providers, adapters or callbacks, and
  new code depends on KeyCrypt's `auth()` and `authorize*` functions, never on `next-auth` types
  directly.

## Triggers for acting

Start (c) when any of these happens:

1. **An unpatched advisory** in Auth.js affecting what KeyCrypt uses (JWT/cookie handling, the
   Credentials flow, `/api/auth` routes, CSRF), with no fixed release within 30 days of disclosure,
   or a disclosure under the 90-day rule without a fix.
2. **End of maintenance**: the repository is archived, or Auth.js or Better Auth announce that
   security fixes for v5 end.
3. **Next.js moves past the peer range**: a Next.js major KeyCrypt needs (for a security fix or
   support) that `next-auth`'s `peerDependencies` don't allow, or that breaks it.
4. **No release for 12 months** (that is, nothing after July 2027), even if nothing is known to be
   broken.
5. **The audit report** recommends removing or replacing it.

Check the triggers at every release ([docs/release-process.md](../release-process.md)) and when
Dependabot or the advisory database reports anything for `next-auth` or `@auth/core`.

## Consequences

- No code changes now. `next-auth`, `@auth/core` and `@auth/prisma-adapter` stay pinned exactly.
- If (c) goes ahead: the threat model's "Sessions" entry changes (opaque database sessions instead
  of JWTs with `tokenVersion`), the README's security table and CLAUDE.md's Auth.js notes change,
  every user signs in again once, and the extension needs a release with the new cookie name.
- Revisit this ADR at the triggers above or after the audit report, whichever comes first.
