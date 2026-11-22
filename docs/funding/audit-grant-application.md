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

| Task                                                                                                           | Hours   | Cost      |
| -------------------------------------------------------------------------------------------------------------- | ------- | --------- |
| Audit preparation: refresh the review pack and test vectors, freeze the audited commit, answer the auditors    | [hours] | [€]       |
| Independent security audit (only if not provided by NLnet's support services)                                  | n/a     | [€ quote] |
| Fixing the audit's findings, with tests, and publishing the report                                             | [hours] | [€]       |
| Deploy exactly the build the release hashes (build once in CI, deploy the prebuilt output) and signed releases | [hours] | [€]       |
| Vault integrity against a malicious server: per-item versions in the AAD and an authenticated item list        | [hours] | [€]       |
| Vault-key rotation, and signed shares so recipients can verify the sender                                      | [hours] | [€]       |
| Documentation for self-hosters and reviewers                                                                   | [hours] | [€]       |
| **Total** (between €5,000 and €50,000 for a first grant)                                                       |         | **[€]**   |

### Comparison with other efforts (max. 4,000 characters)

Use [docs/positioning.md](../positioning.md), which compares KeyCrypt with Bitwarden, Vaultwarden,
Proton Pass and KeePassXC from their own documentation. The honest version: those are more mature;
KeyCrypt's difference is a small, readable codebase with written invariants, test vectors and
build verification, and a one-container self-hosted setup.

### Significant technical challenges (max. 4,000 characters)

- Making a web app's delivered code verifiable: today Vercel's hosted build of a tagged commit
  produces different files from the CI build that published the manifest (found on v0.3.0), so the
  fix is deploying the hashed build itself.
- Detecting rollback and withheld items without a trusted server (threat model, "Future work").
- Rotating the vault key safely across items, folders, sharing keys, recovery and passkey wraps.
- Authenticating share senders while keeping the server unable to read shares.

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

From [docs/security-review.md](../security-review.md) §1: the crypto module (`src/lib/crypto`), the
browser flows that derive, wrap and re-wrap keys, the item and folder payload envelopes and their
AAD, the in-memory key and auto-lock, every server action and its validation, sign-in (password,
TOTP, passkeys, re-authentication, sessions, rate limits), the extension API and the extension's key
handling, the CSP and headers, and the encrypted offline copy. Out of scope: hosting, the database,
email delivery and the browser itself.

## Milestones (each one a payment request)

1. **Audit-ready**: review pack and test vectors current; audited commit tagged; auditors briefed.
2. **Audit report received**: findings triaged with severities, as in SECURITY.md.
3. **Findings fixed**: every critical and high finding fixed with tests, the rest fixed or explained;
   the report published with the fixes.
4. **Verifiable deployments**: production serves the exact build the release hashed, releases are
   signed, and `verify:deployment` passes against the demo.
5. **Integrity and rotation**: vault-key rotation, signed shares, and rollback detection shipped and
   documented.

## Before submitting

- [ ] Eligibility (European dimension) settled
- [ ] Fund chosen after reading CodeSupply's guide too
- [ ] Proposal written in your own words; AI-use questions answered
- [ ] Budget filled with your rate; audit quote or NLnet's audit service confirmed
- [ ] Security token requested (the form links to the request)
- [ ] Submitted before 3 January 2027, 12:00 CET
