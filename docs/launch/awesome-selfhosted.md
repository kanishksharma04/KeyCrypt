# awesome-selfhosted: notes for a listing (not submitted)

**Status: not submitted, and not eligible yet.** Checked on 9 December 2026 against
[awesome-selfhosted-data's CONTRIBUTING.md](https://github.com/awesome-selfhosted/awesome-selfhosted-data/blob/master/CONTRIBUTING.md),
its [addition template](https://github.com/awesome-selfhosted/awesome-selfhosted-data/blob/master/.github/ISSUE_TEMPLATE/addition.md)
and its pull request template. Read them again on the day.

**Two rules decide how to use this file:**

1. **Age.** The PR checklist requires that the software "was first released more than 4 months
   ago". KeyCrypt's first GitHub Release, v0.3.0, was published on 2 December 2026, so don't submit
   before **2 April 2027**.
2. **Written by a person.** The guide says "Machine/LLM-generated contributions are not allowed and
   will result in a ban", and the PR checklist asks you to confirm "The submission was done by a
   human, not a machine/LLM." This file was prepared with an AI assistant, so it gives the rules
   and checked facts only. Write the entry, above all its description, yourself, and submit it
   yourself.

## Where the entry goes

- Repository: [awesome-selfhosted/awesome-selfhosted-data](https://github.com/awesome-selfhosted/awesome-selfhosted-data),
  one YAML file per project in `software/`, named in kebab-case (`software/keycrypt.yml`).
- One item per pull request. Remove comments and unused optional fields. Merges happen "at least
  ~1 week after approval".

## Fields and the facts for each

Required fields (the template: "all fields are mandatory unless noted otherwise"):

| Field             | Rule from the guide                                                             | Fact checked in this repository                                                                                                                  |
| ----------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `name`            | The project's name                                                              | KeyCrypt                                                                                                                                         |
| `website_url`     | The project homepage                                                            | There is no separate homepage; the repository is `https://github.com/kanishksharma04/KeyCrypt`                                                   |
| `source_code_url` | Where the full source can be downloaded                                         | `https://github.com/kanishksharma04/KeyCrypt`                                                                                                    |
| `description`     | Under 250 characters, sentence case; see below                                  | **Yours to write.** What it does: see the facts below                                                                                            |
| `licenses`        | Identifiers that exist in the data repository's `licenses.yml` (SPDX preferred) | MIT (`LICENSE`); check that `MIT` is in `licenses.yml`                                                                                           |
| `platforms`       | "should match the platforms required to install and run the software"           | Node.js (22 or newer) and Docker (`ghcr.io/kanishksharma04/keycrypt`); the list's names are in `platforms/` (the template's example is `Nodejs`) |
| `tags`            | Names from `tags/`                                                              | `Password Managers` (the tag Vaultwarden and Passbolt use)                                                                                       |

Optional fields:

- `demo_url`: only for interactive demos, and "If login credentials are required to access the
  demo, please link to the credentials directly." The demo needs an invite code, so leave this out
  unless you publish a code.
- `depends_3rdparty`: whether it depends on a third-party service outside the user's control.
  KeyCrypt doesn't: PostgreSQL is bundled; SMTP, Upstash and the Have I Been Pwned check are all
  optional.
- `related_software_url`, `icon_url`: optional; leave out unless you have them.

Don't add `stargazers_count`, `updated_at`, `archived`, `current_release` or `commit_history`:
they appear in existing files but the template doesn't list them, so they look tool-generated.

## Description rules

- "shorter than 250 characters, sentence case".
- No redundant terms: "avoid ... _open-source_, _free_, _self-hosted_".
- Short form: "`Minimalist text adventure game` would be preferred to `A minimalist text adventure
game` or `$PROJECT is a minimalist text adventure game`".
- If you present it as an alternative to other products, end with "(alternative to $PRODUCT1,
  $PRODUCT2)".

Facts a description could draw on: a password manager whose vaults are encrypted in the browser
(the server stores only ciphertext); items, folders, sharing, shared family vaults, passkeys,
imports from other password managers, a browser extension, an offline read-only copy; releases
publish hashes of every served file so a deployment can be checked.

## PR checklist items to be able to tick

Also from the template: searched existing issues and PRs (including closed ones); not already
listed at awesome-sysadmin and the other lists it names; actively maintained; working installation
instructions ([docs/self-hosting.md](../self-hosting.md)).
