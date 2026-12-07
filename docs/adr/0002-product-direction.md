# ADR 0002: KeyCrypt's product direction

- **Status:** Accepted
- **Date:** 2026-11-22
- **Decided by:** the maintainer
- **Scope:** what the roadmap builds next ([positioning.md](../positioning.md#roadmap)) and how the
  remaining launch-plan points (26 to 35) are carried out

## Context

KeyCrypt works today as a web app, a PWA with a read-only offline copy and a browser extension for
Chrome and Firefox. It has passkey sign-in and unlock, read-only sharing, a recovery kit, a
threat model, a review pack with test vectors, and published build hashes. It has one maintainer,
no independent audit and no native apps (see "What it isn't (yet)" in positioning.md).

A small project can't chase every gap at once. Bitwarden and Proton Pass are far ahead on mobile
apps, autofill and passkey storage; competing with them on breadth isn't realistic. The open
question is which kind of user KeyCrypt serves first, because that decides what the next months
build and what they leave out.

## Options

### (A) The verifiable, readable password manager for self-hosters and families

Invest in what makes KeyCrypt checkable and pleasant to run yourself: the independent audit,
deployments that provably match the published build, integrity against a malicious server,
families and shared vaults, and tools for whoever operates an instance. Mobile means a good mobile
web and PWA experience. No native apps.

- **For:** builds on what already sets KeyCrypt apart (a small codebase, written invariants, test
  vectors, build hashes, one container). The work is within reach of one or two maintainers, and
  every piece of it also strengthens the audit and the grant case
  ([funding draft](../funding/audit-grant-application.md)).
- **Against:** no mobile autofill and no passkey storage for websites, which many people expect
  from their main password manager. That caps the audience at people willing to copy and paste on
  phones or to keep another manager for those cases.

### (B) A product for daily users

Mobile autofill and passkey storage come first: native iOS and Android apps (or an autofill
service), and the browser extension as a passkey provider.

- **For:** closes the gaps that most often stop someone from switching their main vault.
- **Against:** native apps are a second and third codebase, each with its own key handling and
  review scope, app-store accounts and release process. It competes head-on with mature, audited
  products on their strongest ground, and it pushes the audit and the integrity work back, so the
  product would grow while staying unreviewed.

### (C) A reference and teaching implementation

Treat KeyCrypt as a well-documented example of a zero-knowledge web vault: prioritise
explanations, diagrams, test vectors and clarity of code over features; don't promise that people
should keep real vaults in it.

- **For:** cheapest to sustain, and honest about a one-person project.
- **Against:** throws away the self-hosting and sharing work already built, and gives few reasons
  for anyone to run it or to fund an audit.

## Decision

**(A): the verifiable, readable password manager for self-hosters and families.**

KeyCrypt invests in verification, the independent audit, self-hosting and families. It doesn't
build native apps. Mobile support is the web app and PWA.

## Consequences

### For plan points 26 to 35

| Point                                       | Under (A)                                                                                                                                                                                                                                      |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 26 Crypto size budget                       | Unchanged. Core to (A): it keeps the reviewed surface small.                                                                                                                                                                                   |
| 27 Deploy the verified build, sign releases | Unchanged and a priority: "verifiable" means production serves exactly the files the release hashes.                                                                                                                                           |
| 28 Rotate the vault key                     | Unchanged.                                                                                                                                                                                                                                     |
| 29 Signed shares                            | Unchanged. Shared vaults (34) reuse the signing key.                                                                                                                                                                                           |
| 30 Rollback and withheld-item detection     | Unchanged. Core to (A): a self-hosted server is still a server the threat model doesn't trust.                                                                                                                                                 |
| 31 Prepare the independent audit            | Unchanged and a priority. The audit scope includes 27 to 30.                                                                                                                                                                                   |
| 32 Operator admin page                      | Unchanged. Core to (A): self-hosters are operators.                                                                                                                                                                                            |
| 33 Bitwarden and KeePass import             | Unchanged. Makes moving a family or a self-hosted setup to KeyCrypt realistic.                                                                                                                                                                 |
| 34 Families: shared vaults                  | **Goes ahead**, since (A) includes families: write ADR 0004 first, ship shared vaults with owner, editor and viewer roles, and design emergency access in the same ADR (it ships later if it doesn't fit).                                     |
| 35 Mobile polish                            | **Mobile web and PWA only**: bottom navigation, 44px touch targets, safe areas, full-screen item details, reachable copy buttons, an install prompt, and a Playwright mobile project. **No** native-app or mobile-autofill ADR (that was (B)). |

Under (B), point 35 would have added a mobile-autofill ADR and passkey storage would have moved
ahead of 32 to 34. Under (C), points 32 to 34 would have been dropped in favour of documentation.
Neither applies.

### For the roadmap

- [positioning.md](../positioning.md#roadmap) is reordered to match: the audit and verifiable
  deployments first, then integrity and key rotation, then families, then operator tools and
  imports, then mobile web.
- **Not planned:** native mobile apps and mobile autofill. Storing passkeys for websites stays off
  the roadmap for now; it doesn't need a native app, so it can be reconsidered after the audit
  without revisiting this ADR.
- File attachments come after families, because they widen both the crypto and the storage that
  self-hosters have to run.
- New features are weighed by what they add to the audit scope (point 26's budget makes that
  explicit).

### Revisit if

- The audit is done and its findings fixed, and people running KeyCrypt for their families report
  that the lack of mobile autofill is the main reason they keep another password manager. Then
  write a new ADR on autofill (an OS autofill service, or a native app) rather than reopening this
  one.
- KeyCrypt gains enough maintainers to keep a second codebase reviewed and released.

## Addendum (2026-12-07): crypto feature freeze until the audit

- **Status:** Accepted
- **Decided by:** the maintainer

**Decision.** From 7 December 2026 until the independent audit report is published, the crypto
core (`src/lib/crypto`) is frozen for features:

- **No new cryptographic features or primitives**: no new algorithms, key types, KDFs, key
  hierarchies, payload formats, AAD labels or protocols, and no new modules in `src/lib/crypto`.
- **Only bug and security fixes** go in, including fixes for audit findings, dependency updates
  that don't change behaviour, and tests or comments.
- **`CRYPTO_BUDGET` stays at 2,100** code lines (`scripts/lib/crypto-budget.mjs`). No ADR may
  raise it during the freeze.

**Why.** An audit reviews a fixed scope. Every line added to `src/lib/crypto` while the auditors
are scoping, quoting or reading is code they either miss or have to be paid to read again, and a
moving target makes the report describe a version nobody runs. The budget already measures that
scope ([security-review.md](../security-review.md#size-budget)); the freeze stops it growing.

**What this delays.** Roadmap work that needs new cryptography waits for the report: emergency
access (designed in [ADR 0005](0005-shared-vaults-and-emergency-access.md)) and encrypted file
attachments. Features outside `src/lib/crypto` that only reuse its existing public API
(`@/lib/crypto`) without new primitives can still ship, but are weighed against what they add to
the audit's server and extension scope.

**When it ends.** When the audit report is published and its findings are fixed or answered. Then
update this addendum with the date and link the report. A security fix that can't be written
within the freeze (for example one that needs a new primitive) is allowed, with an ADR that says
so.
