# Triage

How issues and pull requests are sorted, and how fast they get an answer. For maintainers
([MAINTAINERS.md](../MAINTAINERS.md)).

## First: is it a security report?

Anything that could expose vault data, keys or another user's account goes through
[SECURITY.md](../SECURITY.md), never a public issue. If one arrives in public, hide its details
(edit or lock the issue), thank the reporter, and move it to a private advisory.

## Response targets

| What                                        | Target                                       |
| ------------------------------------------- | -------------------------------------------- |
| Security report: acknowledge                | within 3 business days (SECURITY.md)         |
| Security report: confirmed or not, severity | within 7 days (SECURITY.md)                  |
| Security fix, critical or high              | within 30 days of confirmation (SECURITY.md) |
| Security fix, medium or low                 | within 90 days of confirmation (SECURITY.md) |
| New issue or discussion: first reply        | within 7 days, best effort                   |
| Pull request: first review                  | within 14 days, best effort                  |
| Dependabot security update                  | merged or answered within 7 days             |

With one maintainer these are targets, not promises; say so when you're late.

## Labels

Kind (one per issue):

| Label                                          | Use for                                         |
| ---------------------------------------------- | ----------------------------------------------- |
| `bug`                                          | Something doesn't work as documented            |
| `enhancement`                                  | A new feature or a change in behaviour          |
| `documentation`                                | Docs only                                       |
| `question`                                     | A question; usually better moved to Discussions |
| `dependencies`, `github_actions`, `javascript` | Set by Dependabot                               |

Area (any that apply; create them with the commands below if they're missing):

| Label          | Use for                                                                                    |
| -------------- | ------------------------------------------------------------------------------------------ |
| `crypto`       | Touches `src/lib/crypto` or how keys are derived, wrapped or used; needs a second reviewer |
| `extension`    | The browser extension                                                                      |
| `self-hosting` | Docker, reverse proxies, migrations, backups                                               |
| `a11y`         | Accessibility                                                                              |

State:

| Label                             | Use for                                      |
| --------------------------------- | -------------------------------------------- |
| `needs-repro`                     | Can't act until there are steps to reproduce |
| `good first issue`, `help wanted` | Open for contributors                        |
| `duplicate`, `invalid`, `wontfix` | Closed without a change (say why)            |

```bash
gh label create crypto --color b60205 --description "Touches key derivation, wrapping or encryption"
gh label create extension --color 1d76db --description "Browser extension"
gh label create self-hosting --color 0e8a16 --description "Docker, proxies, migrations, backups"
gh label create a11y --color 5319e7 --description "Accessibility"
gh label create needs-repro --color fbca04 --description "Needs steps to reproduce"
```

## Weekly pass

1. New issues: label, reply, close duplicates.
2. Discussions: answer, or turn reproducible reports into issues.
3. Dependabot pull requests: merge patch and minor updates when CI passes; take majors one at a time.
4. Check that `main` is green and the demo is up.
