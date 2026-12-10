# Governance

How decisions about KeyCrypt are made, and by whom. Who holds which role, how to become a
maintainer and what release access involves are in [MAINTAINERS.md](MAINTAINERS.md).

KeyCrypt is a password manager whose core promise is that the server never sees vault contents.
Its rules are built around keeping that promise even as more people work on it.

## Roles

| Role                 | Who                                         | Can                                                                                                                                    |
| -------------------- | ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **Contributor**      | Anyone who opens an issue, discussion or PR | Propose changes and ADRs, review pull requests (a review from anyone is welcome; it just doesn't count toward a merge)                 |
| **Maintainer**       | Listed in [MAINTAINERS.md](MAINTAINERS.md)  | Review and merge pull requests, triage ([docs/triage.md](docs/triage.md)), accept ADRs as described below                              |
| **Release manager**  | A maintainer with release access            | Tag releases, hold the release secrets and production environments ([MAINTAINERS.md](MAINTAINERS.md#release-access))                   |
| **Security contact** | A maintainer who receives private reports   | Read and answer reports made under [SECURITY.md](SECURITY.md), coordinate fixes and advisories                                         |
| **Lead maintainer**  | One maintainer (today the only one)         | Everything above, plus repository administration, adding and removing maintainers, and the final say when maintainers disagree (below) |

One person may hold several roles. Today Kanishk Sharma holds all of them.

## How decisions are made

### Everyday changes

Bug fixes, features within the agreed direction, docs and dependency updates go through pull
requests. A maintainer merges after review and green CI. With one maintainer, that maintainer's
own changes can't be reviewed by anyone else; CI, the test suites and the crypto size budget are
the check. With two or more:

- Every pull request needs an approving review from a maintainer other than its author.
- Changes to `src/lib/crypto`, server actions (`src/server`), `src/proxy.ts`, authentication
  (`src/lib/auth*.ts`, `src/lib/authorize-*.ts`) or the extension's key handling need **two**
  maintainer approvals, at least one of them from a maintainer who knows the
  [threat model](docs/threat-model.md) well enough to have reviewed a change there before.

### Decisions that need an ADR

Write an Architecture Decision Record in [docs/adr](docs/adr/) (the next free number, in the style
of the existing ones) for anything that:

- changes what the server stores or can see, or the threat model;
- adds or changes cryptography: a primitive, key, format, AAD label or KDF, or raises the crypto
  size budget ([CONTRIBUTING.md](CONTRIBUTING.md#crypto-size-budget));
- changes the product direction ([ADR 0002](docs/adr/0002-product-direction.md)), such as a new
  platform or audience;
- adds a runtime dependency to the security-relevant parts, or replaces one (for example the
  authentication library);
- changes this document.

An ADR starts as **Proposed**, in a pull request, and lists the options considered, the
trade-offs and what would change the decision. It becomes **Accepted** (or **Rejected**) when:

1. it has been open for comment for at least **7 days** (14 for cryptography), linked from a
   Discussion so users can weigh in;
2. no maintainer objects, or every objection has been answered in the ADR (lazy consensus); and
3. a maintainer other than the author approves it (while there is one maintainer, the lead
   maintainer accepts it and says so under "Decided by").

Accepted ADRs aren't edited to change their decision: a new ADR supersedes them and both say so.
Some ADRs stay Proposed until evidence arrives (for example
[ADR 0006](docs/adr/0006-one-password-or-two.md), which waits for launch feedback).

### Standing rules

These hold until an ADR changes them:

- The security rules in [CONTRIBUTING.md](CONTRIBUTING.md#security-rules) and
  [CLAUDE.md](CLAUDE.md).
- The **crypto feature freeze** until the independent audit report is published
  ([ADR 0002 addendum](docs/adr/0002-product-direction.md#addendum-2026-12-07-crypto-feature-freeze-until-the-audit)).
- **Production is deployed only by a release** from a signed, hashed build
  ([docs/release-process.md](docs/release-process.md)); nobody deploys it by hand.
- Security reports are handled privately under [SECURITY.md](SECURITY.md), never in public.

### When maintainers disagree

Discuss it in the pull request or a Discussion, and write down the options. If maintainers still
disagree after 14 days, the lead maintainer decides and records the reasoning in the ADR or the
pull request. For security questions, the more cautious option wins until the disagreement is
resolved.

## Adding and removing maintainers

The lead maintainer adds maintainers after the steps in
[MAINTAINERS.md](MAINTAINERS.md#becoming-a-maintainer), with the agreement of the existing
maintainers. A maintainer who is inactive for six months without saying so is asked whether they
want to continue; if they don't answer within a month, their access is removed and their secrets
rotated ([MAINTAINERS.md](MAINTAINERS.md#when-someone-leaves)). They can come back the same way
they joined.

If the lead maintainer steps down, they name a successor from the maintainers before leaving and
hand over repository administration. If there's no other maintainer, the README says the project
is unmaintained, and the hosted demo is shut down after at least 30 days' notice to its users so
they can export their vaults. Self-hosters keep the code under the MIT licence.

## Changing this document

By pull request, as a decision that needs an ADR (above). Small fixes (typos, links, facts that
changed) are ordinary pull requests.
