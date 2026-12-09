# Security policy

KeyCrypt is a zero-knowledge password manager: vault items are encrypted in the browser and the
server stores only ciphertext. We take reports about anything that weakens that seriously.
[`docs/threat-model.md`](docs/threat-model.md) describes what KeyCrypt protects, against whom, and
where its limits are.

## Reviewing KeyCrypt

If you want to review KeyCrypt's cryptography, start with the
[security review pack](docs/security-review.md): scope, invariants, key hierarchy, data flows,
known limitations, how to run every test suite, and [test vectors](docs/test-vectors.json) for
each construction (key derivation, key wrapping, item encryption with AAD, the recovery key,
passkey unlock, the encrypted export and sharing). KeyCrypt hasn't had an independent audit yet.

## If your password, recovery key or a device was exposed

That isn't a vulnerability report: follow the
[account-compromise runbook](docs/runbooks/account-compromise.md). It covers the account password,
the master password, the recovery key, a two-factor device and a lost or shared signed-in device,
step by step, with the Settings page names.

## Supported versions

KeyCrypt publishes versioned releases ([GitHub Releases](https://github.com/kanishksharma04/KeyCrypt/releases),
notes in [CHANGELOG.md](CHANGELOG.md)) from `main`. Security fixes land on `main` first and ship in
the next release.

| Version                                 | Supported |
| --------------------------------------- | --------- |
| `main` (latest)                         | ✅        |
| Latest release (currently 0.5.x)        | ✅        |
| Older releases, older commits and forks | ❌        |

Self-hosters should update to the latest release, or the latest `main`, when a fix is announced.

## Reporting a vulnerability

**Please do not open a public issue, pull request or discussion for a security problem.**

Report it privately through GitHub's private vulnerability reporting for this repository:

**<https://github.com/kanishksharma04/KeyCrypt/security/advisories/new>**

Include as much of the following as you can:

- what is affected (the server, the browser app, the browser extension, a dependency),
- steps to reproduce, or a proof of concept,
- the impact you think it has (for example: which data an attacker could read or change),
- the commit or deployment you tested.

The same contact is published in [`/.well-known/security.txt`](public/.well-known/security.txt)
([RFC 9116](https://www.rfc-editor.org/rfc/rfc9116)).

## What to expect

| Step                                            | Target                                  |
| ----------------------------------------------- | --------------------------------------- |
| Acknowledge your report                         | within 3 business days                  |
| Initial assessment (confirmed or not, severity) | within 7 days                           |
| Fix for a critical or high-severity issue       | within 30 days of confirmation          |
| Fix for a medium or low-severity issue          | within 90 days of confirmation          |
| Public advisory                                 | when the fix is released, crediting you |

We'll keep you updated through the advisory thread, and agree a disclosure date with you. If a
fix needs longer, we'll tell you why.

## Scope

In scope: this repository's code — the web app, its server actions and API routes, the
cryptography in `src/lib/crypto`, the browser extension (`extension/`) and the self-hosting image
(`Dockerfile`, `docker-compose.yml`).

Especially interesting:

- anything that lets the server, or someone with database access, read vault contents, item
  names, folder names or the master password,
- ways to make the browser accept tampered ciphertext, or ciphertext swapped between rows,
- authentication or authorisation bypasses (reading or changing another user's data),
- weaknesses in key derivation, key wrapping, the recovery key or the export format.

Out of scope: attacks the [threat model](docs/threat-model.md#attacks-not-covered) lists as not
covered (a compromised device, phishing, a malicious server shipping malicious JavaScript, or
a malicious server rolling an item back to an older ciphertext, withholding items or changing
plain-text metadata),
denial of service through volume, missing best-practice headers without a demonstrated impact, and
reports from automated scanners without a working attack.

## Severity

We rate reports by what an attacker can actually do, starting from KeyCrypt's promise that the
server never sees vault contents. These examples are guidance, not a contract; we'll explain our
rating and adjust it if you show more impact.

| Severity     | What it means                                                                                  | KeyCrypt examples                                                                                                                                                                                                                                                                                                                                                  |
| ------------ | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Critical** | Plaintext vault data, or the keys that protect it, exposed without the user's master password. | The server, a database dump or another user can recover a master password, vault key, recovery key or decrypted item; a bug makes the browser send plaintext or an unwrapped key to the server; script injection (XSS) in the unlocked vault that bypasses the CSP; a way to unlock someone else's vault.                                                          |
| **High**     | Breaking a cryptographic guarantee, or reading or changing another user's data.                | Making the browser accept tampered or swapped ciphertext as genuine (an AAD or tag check that can be skipped); reading, changing or deleting another user's ciphertext or metadata (IDOR); signing in as another user, or skipping two-factor sign-in or a required password confirmation; weakening key derivation (accepting KDF parameters outside the limits). |
| **Medium**   | A real weakness that needs unusual conditions, or leaks metadata.                              | Learning another user's item types, counts or sharing relationships; bypassing a rate limit for sign-in or recipient lookup at scale; the offline copy or extension keeping key material longer than documented; CSRF on a state-changing request that does not expose secrets.                                                                                    |
| **Low**      | Hardening and defence-in-depth issues with little direct impact.                               | A missing or weaker security header with no working attack; account enumeration beyond what the threat model already lists; verbose errors that reveal no secrets.                                                                                                                                                                                                 |

Attacks the threat model lists as [not covered](docs/threat-model.md#attacks-not-covered) are out
of scope whatever their impact, unless you find a way around a mitigation it does describe.

## Recognition

- **Thanks list**: with your permission, you're named in
  [`docs/security-acknowledgments.md`](docs/security-acknowledgments.md) once the fix ships.
- **Advisory credit**: the GitHub security advisory for your report credits you (name or handle of
  your choice, or anonymous if you prefer).
- **No monetary bounty yet, public credit only.** This is a choice by the maintainer for a small,
  unfunded project, not a permanent rule. It may change (for example, if KeyCrypt gets funding or
  joins a bounty platform); any change will be announced here, and won't apply to reports made
  before it.

## Safe harbour

We won't pursue or support legal action against good-faith research that follows this policy: test
only against your own accounts (or a local or self-hosted instance), don't access or change other
people's data, don't degrade the service for others, and give us reasonable time to fix the issue
before disclosing it.
