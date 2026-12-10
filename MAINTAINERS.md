# Maintainers

How decisions are made, and what each role may do, is in [GOVERNANCE.md](GOVERNANCE.md). This file
says who holds the roles, how to join, and what release access involves.

## Who maintains KeyCrypt

| Name           | GitHub                                                | Role                                                                 |
| -------------- | ----------------------------------------------------- | -------------------------------------------------------------------- |
| Kanishk Sharma | [kanishksharma04](https://github.com/kanishksharma04) | Lead maintainer, release manager, security contact, repository admin |

KeyCrypt has **one maintainer** today. Everything below is written so a second one can join and
share the work; until then, response times in [SECURITY.md](SECURITY.md) are best effort.

## Roles

- **Maintainer**: reviews and merges pull requests, triages issues ([docs/triage.md](docs/triage.md)),
  keeps CI green and dependencies current.
- **Release manager**: cuts releases ([docs/release-process.md](docs/release-process.md)), holds the
  release secrets, checks that the deployment matches the published build.
- **Security contact**: receives private reports through
  [GitHub private vulnerability reporting](https://github.com/kanishksharma04/KeyCrypt/security/advisories/new),
  coordinates fixes and advisories as described in [SECURITY.md](SECURITY.md).

The review rules for two or more maintainers (a second reviewer for every change, two for
cryptography, server actions and authentication) are in
[GOVERNANCE.md](GOVERNANCE.md#everyday-changes).

## Becoming a maintainer

There's no fixed bar, but these are what the existing maintainers look for:

1. A record of merged contributions over a few months, including reviews of other people's pull
   requests.
2. Familiarity with the [threat model](docs/threat-model.md) and the
   [security review pack](docs/security-review.md): you can explain why the server never receives
   the master password, the vault key or plaintext, and how the AAD binds each ciphertext to its row.
3. Agreement to follow [CONTRIBUTING.md](CONTRIBUTING.md), [GOVERNANCE.md](GOVERNANCE.md) and the
   security process.
4. Two-factor authentication on your GitHub account (a passkey or security key preferred).

Ask in [Discussions](https://github.com/kanishksharma04/KeyCrypt/discussions) or email the lead
maintainer through the address on their GitHub profile.

Access comes in steps:

1. **Maintainer.** Added as a collaborator on the repository. The repository belongs to a personal
   GitHub account, which offers only one collaborator level (write access: push, merge, labels,
   issues, re-running workflows); GitHub's separate triage and maintain roles need an
   organization. Moving the repository to an organization is the first thing to do when a second
   maintainer joins, so that roles can be narrower and two-factor authentication can be enforced.
2. **Security contact**, after shadowing one security report: added to private advisories as
   they arrive.
3. **Release manager**, after shadowing one release: see [Release access](#release-access).

## Release access

A release is a pushed tag `vX.Y.Z`. The Release workflow then deploys production with the
repository's secrets, so **anyone who can push a tag can deploy production**. Before a second
person has write access, the lead maintainer turns on:

- a **tag ruleset** for `v*` that only release managers may create, update or delete;
- **required reviewers** on the GitHub `Production` environment (the release managers), so every
  production deploy waits for an approval; and
- **branch protection** (or a ruleset) on `main`: pull requests with an approving review and
  green CI, no force pushes.

None of these are on today, because there is only one person to approve.

What a release manager holds, by place (the full inventory, with rotation steps, is in
[docs/release-process.md](docs/release-process.md#secrets)):

| Place                               | What                                                                                                                                             | Who can change it                                                                                          |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| GitHub repository secrets           | `VERCEL_TOKEN`, `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`; the `PRODUCTION_URL` variable                        | Repository admins only (on a personal account, only the owner)                                             |
| GitHub environment `Production`     | `PRODUCTION_DATABASE_URL` (production migrations)                                                                                                | Repository admins                                                                                          |
| Vercel project (team)               | Production environment variables (`DATABASE_URL`, `AUTH_SECRET`, `TOTP_ENCRYPTION_KEY`, `CRON_SECRET`, SMTP, Upstash, …), deployments, rollbacks | Members of the Vercel team. Adding a second member needs a paid Vercel plan; the Hobby plan has one member |
| Neon, Upstash and the SMTP provider | The database, rate-limit store and email credentials behind those variables                                                                      | Each service's own account owner                                                                           |

Rules for release managers:

- **Two-factor authentication everywhere above**: GitHub, Vercel, Neon, Upstash and the email
  provider, preferably with a passkey or security key. Turn it on before you get access; losing it
  means losing access until the lead maintainer restores it.
- Use **your own credentials**, never a shared login. A `VERCEL_TOKEN` is created under the release
  manager's own Vercel account, scoped to the project's team, with an expiry (tracked in
  `.github/secret-expiry.json`).
- Never deploy production by hand (`vercel --prod` skips the signed build), never run Prisma
  commands against production outside the Release workflow, and never print, paste or log a secret
  value.

## Handing over secrets

Most access is given, not copied: a new release manager gets their own account on each service
and is added to it, and creates their own tokens. A value that only exists once (for example
`NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`, which must match in GitHub and on Vercel) isn't passed on;
an admin **generates a new one** and sets it in both places, and the next release uses it.

When a value really must change hands (for example a provider credential that can't be issued per
person):

- send it through an end-to-end encrypted password-manager share (a KeyCrypt share works: compare
  the key fingerprints in person or by a call first), never by email, chat or an issue;
- rotate it once the new holder has it, if the old holder is leaving.

## When someone leaves

Say so in Discussions (or the lead maintainer does, for an inactive maintainer;
see [GOVERNANCE.md](GOVERNANCE.md#adding-and-removing-maintainers)). Then, within a week:

1. Remove them as a collaborator, from private advisories, from the Vercel team and from every
   service account in the table above.
2. Revoke any `VERCEL_TOKEN` they created and replace the GitHub secret with a token of a remaining
   release manager.
3. Rotate every secret they could have read. Vercel values are stored as Sensitive, but anyone who
   could deploy could have read them from a build, so for a departing release manager that means
   all of them:
   - `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` (GitHub and Vercel together);
   - `PRODUCTION_DATABASE_URL` and `DATABASE_URL` (reset the database role's password);
   - `CRON_SECRET`, the Upstash credentials, the SMTP credentials and `SIGNUP_INVITE_CODE`;
   - `AUTH_SECRET`, which signs everyone out: do it at a quiet time and say so in the release
     notes;
   - `TOTP_ENCRYPTION_KEY` can't be swapped on its own without breaking existing two-factor setups.
     Plan it separately and write down the decision and its date in this file.
4. Release (or re-run the latest release's deploy job) so production uses the new values, then
   check `/admin` → Configuration health and `pnpm verify:deployment`.
5. Update this file, `.github/secret-expiry.json` and, if they were the security contact,
   [SECURITY.md](SECURITY.md).

Stepping down is normal and doesn't need a reason. Former maintainers can come back the same way
they joined.
