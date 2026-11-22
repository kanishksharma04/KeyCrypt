# Maintainers

## Who maintains KeyCrypt

| Name           | GitHub                                                | Role                                               |
| -------------- | ----------------------------------------------------- | -------------------------------------------------- |
| Kanishk Sharma | [kanishksharma04](https://github.com/kanishksharma04) | Lead maintainer, release manager, security contact |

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

One person may hold several roles. With two or more maintainers:

- every change to `src/lib/crypto`, the server actions in `src/server`, `src/proxy.ts` or the
  extension's key handling needs a review by a maintainer other than its author;
- at least two maintainers can read private security reports and cut a release, so neither depends
  on one person.

## Becoming a maintainer

There's no fixed bar, but these are what the existing maintainers look for:

1. A record of merged contributions over a few months, including reviews of other people's pull
   requests.
2. Familiarity with the [threat model](docs/threat-model.md) and the
   [security review pack](docs/security-review.md): you can explain why the server never receives
   the master password, the vault key or plaintext, and how the AAD binds each ciphertext to its row.
3. Agreement to follow [CONTRIBUTING.md](CONTRIBUTING.md) and the security process.

Ask in [Discussions](https://github.com/kanishksharma04/KeyCrypt/discussions) or email the
lead maintainer through the address on their GitHub profile. New maintainers start with triage and
review rights; release and security access follow once they've shadowed one release and one
security report.

## Stepping down

Say so in Discussions. Access to the repository, release secrets and security reports is removed,
and any secrets you held (for example `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`) are rotated.
