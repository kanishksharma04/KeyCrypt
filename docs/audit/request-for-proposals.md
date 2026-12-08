# Request for proposals: independent security audit of KeyCrypt

**Status:** ready to send; not sent. **Prepared:** 26 November 2026; re-pinned to v0.5.0 on
8 December 2026.

KeyCrypt is an MIT-licensed, self-hostable password manager. Vaults are encrypted in the browser:
the server stores ciphertext, wrapped keys and public keys, and never the master password, the
vault key or decrypted data. It has had no independent audit. We are asking for a fixed-scope
review of its cryptography and of the code that moves keys and ciphertext, with a public report.

## The code to review

|                  |                                                                                                                                        |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Repository       | <https://github.com/kanishksharma04/KeyCrypt>                                                                                          |
| Commit           | `4cd115b228ceb4ac3c438af266a9179e2b654b8a` (`4cd115b`, tag `v0.5.0`, 8 December 2026)                                                  |
| Reviewer's guide | [docs/security-review.md](../security-review.md): scope, invariants, key hierarchy, data flows, known limitations, suggested questions |
| Threat model     | [docs/threat-model.md](../threat-model.md)                                                                                             |
| Design decisions | [docs/adr/](../adr/) (two passwords, product direction and the crypto freeze, vault integrity, encrypted imports, shared vaults)       |
| Test vectors     | [docs/test-vectors.json](../test-vectors.json), from an independent reference implementation                                           |

The first draft of this request (26 November 2026) pinned an earlier commit. Since then:
encrypted imports (Bitwarden encrypted exports, KeePass databases through `kdbxweb`;
[ADR 0004](../adr/0004-encrypted-imports.md)), shared family vaults with roles
([ADR 0005](../adr/0005-shared-vaults-and-emergency-access.md)), an operator page (`/admin`), the
browser extension checking the vault manifest, sign-up and password reset on servers without
email delivery, a production smoke test with automatic rollback in the release workflow, mobile
layout work, and the move to Zod 4 and Prisma 7 (driver adapter, no native engine). The
reviewer's guide covers all of it.

**The crypto core is frozen until your report.** From 7 December 2026, `src/lib/crypto` takes only
bug and security fixes, no new features or primitives, and its size budget stays at 2,100 code
lines ([ADR 0002 addendum](../adr/0002-product-direction.md)). If other work lands before the audit
starts, we will re-pin to the newest release and tell you what changed since `v0.5.0`, so you can
price the difference separately.

Size, as non-blank lines of TypeScript without tests: the crypto core `src/lib/crypto` is about
2,060 code lines (comments and the EFF wordlist excluded, `pnpm check:budget`); server actions
`src/server` about 3,100; browser vault features `src/features/vault` about 12,400 (mostly UI; the
crypto-relevant files are listed in the guide's scope table); the browser extension about 1,700.

## In scope

1. **Cryptography** (`src/lib/crypto`): Argon2id key derivation and its parameter checks; vault-key
   wrapping; AES-GCM item, folder, verifier and manifest encryption and their AAD; the recovery
   key (HKDF); passkey PRF unlock; sharing (ECDH P-256, HKDF, per-share keys) and share signatures
   (ECDSA P-256); shared-vault keys and their AAD; encrypted exports; decrypting Bitwarden encrypted
   exports and the wrapper around `kdbxweb` for KeePass files (KDF bounds on untrusted files);
   TOTP, SSH fingerprints, the password and passphrase generators, and the breached-password
   k-anonymity check.
2. **Browser key flows**: vault setup, unlock, v1→v2 upgrade, master-password change, recovery,
   passkey unlock enrolment, vault-key rotation, sharing, shared vaults (key delivery, signature
   checks, member changes), encrypted imports, and the vault manifest (writes, checks, trust on
   first use). Where extractable keys exist, and for how long.
3. **Server**: every server action and API route (authentication, input validation, per-user
   scoping, re-authentication for destructive actions, rate limits, Serializable transactions and
   the manifest counter), shared-vault roles and membership checks, the operator page, sign-in
   (password, TOTP, passkeys/WebAuthn), sign-up and password reset with and without email
   delivery, sessions and revocation.
4. **Browser extension** (`extension/`): key handling in the background worker, message-sender
   checks, the extension API, form filling, and its vault manifest check.
5. **Web platform defences**: the Content Security Policy and other headers, the service worker
   and the encrypted offline copy in IndexedDB.
6. **Release integrity**: the release workflow that builds once, hashes, signs (Sigstore) and deploys
   that build, the post-deploy smoke test and rollback, and `scripts/verify-deployment.mjs`.

## Out of scope

- Hosting providers (Vercel, Neon, Upstash), the database server, email delivery, the browser
  itself and the operating system.
- Denial of service and load testing.
- Social engineering, and physical attacks on users' devices.
- The limitations the threat model already accepts ("Attacks not covered"), unless you find they
  are worse than described.
- The hosted demo at keycrypt-woad.vercel.app: please test against a local instance (the guide's
  "Getting started"), not the demo, unless we agree otherwise in writing.

## Deliverables

1. A written report: method, findings with severity (Critical, High, Medium, Low,
   Informational), each with affected code, impact, reproduction steps and a recommended fix.
2. A short read-out call with the maintainer.
3. **A retest** of the fixes for Critical, High and Medium findings, and an updated report that
   records the status of each finding.
4. Permission to publish the final report in full.

## Timeline

| Step          | Target                                                                                   |
| ------------- | ---------------------------------------------------------------------------------------- |
| Proposals due | three weeks after you receive this request                                               |
| Audit window  | two to four weeks, starting when funding is confirmed (see below)                        |
| Fixes         | within 30 days of the report for Critical and High findings                              |
| Retest        | within two weeks of us asking                                                            |
| Publication   | the final report, after the retest or 90 days after the first report, whichever is first |

Funding is being sought (for example through NLnet's NGI Zero support services, which include
security audits); the start date depends on it. Please say if your proposal can be funded through
such a programme.

## How findings are handled and published

- Findings are reported privately (GitHub private vulnerability reporting, or a channel you
  prefer), following [SECURITY.md](../../SECURITY.md).
- Fixes land with tests; each fixed finding gets a GitHub security advisory and, where relevant,
  a CVE.
- The final report is published unedited in this repository (`docs/audit/`) and linked from the
  README and the security review pack, with our response to each finding. Unfixed findings are
  published with an explanation.
- Auditors are credited in [docs/security-acknowledgments.md](../security-acknowledgments.md)
  unless they prefer not to be.

## What we ask for in a proposal

- Team, and relevant experience (browser cryptography, password managers, WebAuthn).
- Method and the effort in person-days, split by the in-scope areas above.
- Price, fixed or per day, including the retest.
- Earliest start date, and whether you can work through a funding programme.
- Any part of the scope you would drop or add, and why.

## Contact

Reply through the channel this request reached you on. Questions about scope are welcome before
you send a proposal.
