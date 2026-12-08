# Audit funding: notes for an NLnet proposal (draft, not submitted)

> **Read this first.**
>
> - **Write the proposal yourself.** NLnet asks that proposals be "made by humans, not AI", and
>   its form asks whether generative AI was used, with the prompts
>   ([nlnet.nl/propose](https://nlnet.nl/propose/)). This file was prepared with an AI assistant
>   from the repository and NLnet's published pages. Treat it as research notes and raw material:
>   put the proposal in your own words, and answer the AI questions on the form honestly.
> - **Check eligibility before anything else** (see "Does KeyCrypt qualify?").
> - Facts below were read from NLnet's site on 3 December 2026. Check them again on the day you
>   submit.
> - The code to audit is pinned to release `v0.5.0` (commit `4cd115b`, 8 December 2026), the same
>   pin as [docs/audit/request-for-proposals.md](../audit/request-for-proposals.md). The crypto
>   core is frozen until the report ([ADR 0002 addendum](../adr/0002-product-direction.md)).

## The calls

| Fact                    | What NLnet says                                                                                                                                                                               | Source                                                                                                                          |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Open calls              | "Currently open for proposals: Restack, CodeSupply." The NGI Zero Commons Fund is not listed as open.                                                                                         | [propose](https://nlnet.nl/propose/)                                                                                            |
| Deadline                | "January 3rd 2027, 12:00 CET (noon)" for both                                                                                                                                                 | [call news](https://nlnet.nl/news/2026/20261103-call.html)                                                                      |
| Amount (first proposal) | "Between € 5 000 and € 50 000 for a first grant"; Restack allows up to 150 kEuro per proposal and 500 kEuro per party over time                                                               | [propose](https://nlnet.nl/propose/), [Restack guide](https://nlnet.nl/restack/guideforapplicants/index.html)                   |
| Payment                 | Not upfront: "You divide your project in milestones... Once you reach a milestone you send in an request for payment"                                                                         | [Restack FAQ](https://nlnet.nl/restack/faq/index.html)                                                                          |
| Eligible costs          | Includes "design and development of free and open source software", "security audits", "packaging", and infrastructure costs essential to these; overheads generally not                      | [Restack eligibility](https://nlnet.nl/restack/eligibility/index.html), [FAQ](https://nlnet.nl/restack/faq/index.html)          |
| Licence                 | "any software and hardware must be published under a recognised open source license in its entirety". KeyCrypt is MIT.                                                                        | [Restack guide](https://nlnet.nl/restack/guideforapplicants/index.html)                                                         |
| Scope                   | Proposals "need to fit within the goal of an Open Internet Stack"                                                                                                                             | [Restack](https://nlnet.nl/restack/)                                                                                            |
| Support services        | "We offer support services such as accessibility and security audits, licensing advice, mentoring, packaging and more." An independent security audit is required for projects over 50 kEuro. | [Restack FAQ](https://nlnet.nl/restack/faq/index.html), [Restack guide](https://nlnet.nl/restack/guideforapplicants/index.html) |

Not checked: CodeSupply's own guide, eligibility and FAQ pages. Read them before choosing between
the two funds.

## Does KeyCrypt qualify?

- **European dimension (the main question).** Restack says the project "must however, have a strong
  'European dimension'"; the usual way is team members from Horizon Europe-eligible countries "who
  receive at least 60% of the funds" ([eligibility](https://nlnet.nl/restack/eligibility/index.html)).
  If you're not based in an eligible country, this probably needs a European collaborator doing a
  real share of the work, or a different funder. Settle this first; ask NLnet directly if unsure.
- **Individuals can apply**: "Do I need to have a legal entity... No, you don't" (FAQ).
- **Open Internet Stack fit**: a self-hostable, end-to-end encrypted credential store that people can
  verify fits the privacy and security goals, but the proposal must make that case.
- **AI-related projects** are out of scope; KeyCrypt isn't one.

## The ask, in one line

Fund an independent security review of KeyCrypt's cryptography, server and browser extension, the
fixes it leads to, and the work that makes what users run verifiable.

## Material for each form field

Character limits are the form's ([nlnet.nl/propose](https://nlnet.nl/propose/)).

### Summary (max. 1,000 characters)

Points to cover, in your words:

- KeyCrypt is an MIT-licensed, self-hostable password manager whose vaults are encrypted in the
  browser (Argon2id → wrapped AES-256-GCM vault key, item names included); the server only stores
  ciphertext.
- It is built to be read and checked: the crypto is one small module behind one API, the design is
  written down (threat model, review pack, deterministic test vectors), and releases publish hashes
  of every served file so anyone can check a deployment.
- What's missing for people to trust it with real vaults is an independent review and a
  verification story that holds end to end. This grant pays for both.

### Requested amount and budget breakdown (max. 4,000 characters)

Fill in your own rate (the form asks "What hourly/daily/monthly rate did you use?") and hours. If
NLnet provides the audit as a support service, the audit itself may not need to be in this budget;
the budget then covers the work around it. Ask NLnet which applies.

| Task                                                                                                        | Hours   | Cost      |
| ----------------------------------------------------------------------------------------------------------- | ------- | --------- |
| Audit support: answer the auditors, keep the review pack and test vectors current, re-pin if code moves     | [hours] | [€]       |
| Independent security audit (only if not provided by NLnet's support services)                               | n/a     | [€ quote] |
| Fixing the audit's findings, with tests, and publishing the report and the response to each finding         | [hours] | [€]       |
| Shared vaults: replace the vault key when a member is removed, and cover shared items with a manifest       | [hours] | [€]       |
| Emergency access, as designed in [ADR 0005](../adr/0005-shared-vaults-and-emergency-access.md), after audit | [hours] | [€]       |
| Documentation for self-hosters and reviewers                                                                | [hours] | [€]       |
| **Total** (between €5,000 and €50,000 for a first grant)                                                    |         | **[€]**   |

Already done, so not in the budget (NLnet funds work still to do; describe these as what the
project has already delivered): deploying exactly the build the release hashes, signed releases
and a post-deploy smoke test with rollback (0.4.0–0.4.3); the vault manifest against withheld,
rolled-back and changed items, in the web app and the extension
([ADR 0003](../adr/0003-vault-integrity.md)); vault-key rotation and signed shares; shared vaults;
encrypted imports; the review pack, threat model and test vectors; and audit preparation itself
(the request is pinned to `v0.5.0`).

### Comparison with other efforts (max. 4,000 characters)

Use [docs/positioning.md](../positioning.md), which compares KeyCrypt with Bitwarden, Vaultwarden,
Proton Pass and KeePassXC from their own documentation. The honest version: those are more mature;
KeyCrypt's difference is a small, readable codebase with written invariants, test vectors and
build verification, and a one-container self-hosted setup.

### Significant technical challenges (max. 4,000 characters)

- Fixing audit findings without breaking existing vaults: every stored format is fixed by test
  vectors, so a change to a construction needs a migration that runs in the browser.
- Cutting off a removed shared-vault member: re-keying means re-encrypting every shared item and
  re-sealing the key for each remaining member, from one member's browser, without the server
  learning anything.
- Extending rollback detection to shared vaults, where several people write and no single
  browser's counter is authoritative.
- Emergency access: letting a trusted contact in after a waiting period, without giving the server
  a way in (ADR 0005's design).
- Already solved, and worth describing as experience: making a web app's delivered code
  verifiable (Vercel's own build of a tagged commit differed from the CI build, found on v0.3.0,
  so releases now deploy the hashed build), detecting rollback and withheld items without a
  trusted server, rotating the vault key across every wrap, and authenticating share senders.

### Ecosystem, dependencies, main users (max. 2,000 characters)

Self-hosters, families and small teams who want to read and run the code that protects their
passwords. Built on Next.js, PostgreSQL, the Web Crypto API and `hash-wasm` (Argon2id); a browser
extension for Chrome and Firefox; a Docker image on GHCR. Mention adoption numbers only if you have
real ones.

### Background and experience (max. 2,000 characters)

Your own words: what you've built, and that you maintain KeyCrypt (with a link to the repository
and the release history).

### Other funding sources (max. 1,000 characters)

None so far (confirm before submitting).

## Scope for the auditors

Release `v0.5.0`, from [docs/security-review.md](../security-review.md) §1: the crypto module
(`src/lib/crypto`, about 2,060 code lines, frozen until the report), the browser flows that derive,
wrap and re-wrap keys, the item and folder payload envelopes and their AAD, the vault manifest,
shared vaults (key delivery, signatures, roles), encrypted imports (Bitwarden encrypted exports,
KeePass through `kdbxweb`), the in-memory key and auto-lock, every server action and its
validation, the operator page, sign-in (password, TOTP, passkeys, re-authentication, sessions,
rate limits) with and without email delivery, the extension API and the extension's key handling
and manifest check, the CSP and headers, the encrypted offline copy, and the release workflow
(build once, hash, sign, deploy, smoke test, roll back). Out of scope: hosting, the database, email
delivery and the browser itself.

## Milestones (each one a payment request)

1. **Audit started**: auditors briefed on `v0.5.0` (already tagged, with the review pack and test
   vectors current), or on a later release re-pinned with a list of changes.
2. **Audit report received**: findings triaged with severities, as in SECURITY.md.
3. **Findings fixed**: every critical and high finding fixed with tests, the rest fixed or explained;
   the report published with the fixes; the crypto freeze lifted.
4. **Shared vaults hardened**: re-key on member removal and rollback detection for shared items,
   shipped with test vectors and documented.
5. **Emergency access**: built to ADR 0005, with test vectors, and included in a retest or a
   follow-up review.

## Before submitting

- [ ] Eligibility (European dimension) settled
- [ ] Fund chosen after reading CodeSupply's guide too
- [ ] Proposal written in your own words; AI-use questions answered
- [ ] Budget filled with your rate; audit quote or NLnet's audit service confirmed
- [ ] Security token requested (the form links to the request)
- [ ] Submitted before 3 January 2027, 12:00 CET
