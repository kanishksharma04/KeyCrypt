# Who KeyCrypt is for, and how it compares

## Who it's for

KeyCrypt is for people who want a **small, auditable, self-hostable password manager**:

- **Small**: one Next.js app and one PostgreSQL database, run with a single
  `docker compose up` or on Vercel. The cryptography is one folder (`src/lib/crypto`) behind one
  public API, small enough to read in an afternoon.
- **Auditable**: the design is written down (the [threat model](threat-model.md), a
  [security review pack](security-review.md) and
  [deterministic test vectors](test-vectors.json)), and each release publishes hashes of the
  scripts it serves so a deployment can be [checked against the build](verifying-builds.md).
- **Self-hostable**: MIT-licensed, a multi-arch image on GitHub Container Registry, no
  telemetry, and no dependency on a hosted service. The only outbound request is the opt-in
  Have I Been Pwned check.

It suits individuals, families and small teams who are comfortable running a container behind
HTTPS and who value being able to read the code that protects their vault.

## What it isn't (yet)

Be clear about these before moving your main vault:

- **Not independently audited.** The review pack exists so that an audit can happen; none has
  yet.
- **Not multi-maintainer.** One person maintains it. There's no security team and no
  on-call rotation, and response targets in [SECURITY.md](../SECURITY.md) are best effort.
- **No native mobile apps, and none planned.** It's a web app (installable as a PWA, with a
  read-only offline copy) plus a browser extension for Chrome and Firefox. There are no iOS or
  Android apps and no mobile autofill (see [ADR 0002](adr/0002-product-direction.md)).
- **No organisations or emergency access.** Sharing is read-only, item by item, between
  individual users. There are no shared vaults, roles, SSO, emergency access or file attachments.
- **Doesn't store passkeys for websites.** You can sign in to KeyCrypt with a passkey, and unlock
  the vault with one, but it can't act as a passkey provider for other sites.

## Comparison

A factual comparison with three established password managers, limited to things their own public
documentation or repositories state. Checked in November 2026. Products change; check the linked
sources before relying on a cell. **Unverified** means I couldn't confirm it from a primary
source, not that it's false.

|                                     | KeyCrypt                                                | Bitwarden                                                                                                               | Vaultwarden                                                                     | Proton Pass                                                              | KeePassXC                                                                                |
| ----------------------------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| **What it is**                      | Web app + server                                        | Clients + server, hosted service                                                                                        | Unofficial Bitwarden-compatible **server** (used with Bitwarden's clients) [V1] | Clients + hosted service                                                 | Desktop app, local database file                                                         |
| **Open source**                     | Yes, MIT                                                | Yes: server AGPL-3.0, with some enterprise code under the source-available Bitwarden License [B1]; clients GPL-3.0 [B2] | Yes, AGPL-3.0 [V1]                                                              | Client apps and encryption code are public [P1]; server: unverified      | Yes, GPL-3.0 [K1]                                                                        |
| **Self-hosting**                    | Yes (Docker image, Compose)                             | Yes, official self-hosted deployment (Docker; needs an installation ID from Bitwarden) [B3]                             | Yes, that's its purpose [V1]                                                    | No: Proton says it isn't designed to be self-hosted [P2]                 | Not applicable: no server; you sync the file yourself [K2]                               |
| **End-to-end encryption**           | Yes: encrypted in the browser, server stores ciphertext | Yes [B4]                                                                                                                | Yes, encryption is done by the Bitwarden clients [V1]                           | Yes, AES-256-GCM [P1]                                                    | Not applicable (local): the database file is encrypted [K2]                              |
| **Item names encrypted**            | Yes, and folder names                                   | Yes: item names, folder names and URIs [B4][B5]                                                                         | Same as Bitwarden's clients (inferred from [V1]; not separately verified)       | Yes: "all fields, including metadata", per Proton [P1]                   | Yes: everything in the file is encrypted [K2]                                            |
| **Sign in / unlock with a passkey** | Yes: sign-in, and optional unlock via WebAuthn PRF      | Yes: log in with a passkey, and unlock with PRF-capable passkeys [B6]                                                   | No: login with a passkey isn't supported yet, per a maintainer (2026) [V2]      | No: Proton says you can't log in to Proton Pass apps with a passkey [P3] | Not applicable (unlocks with a password, key file or hardware key; not verified further) |
| **Stores passkeys for websites**    | No                                                      | Yes [B7]                                                                                                                | Yes, through the Bitwarden clients [V2]                                         | Yes [P3]                                                                 | Yes, with the browser extension (since 2.7.7) [K3]                                       |
| **Independent audit or review**     | None yet                                                | Yes, per Bitwarden [B8]                                                                                                 | Unverified                                                                      | Yes, per Proton (Cure53, Recurity Labs) [P4]                             | Yes: published reviews, including an ANSSI CSPN evaluation [K4]                          |

Where KeyCrypt is weaker: no audit, one maintainer, no mobile apps, and no organisations,
emergency access or passkey storage. Bitwarden and Proton Pass are far more mature products. Where
it's deliberately different: a smaller codebase meant to be read end to end, documented
invariants and test vectors, published build hashes, and a single-container self-hosted setup.

### Sources

- [B1] Bitwarden server licensing FAQ: https://github.com/bitwarden/server/blob/main/LICENSE_FAQ.md
- [B2] Bitwarden clients license: https://github.com/bitwarden/clients/blob/main/LICENSE.txt
- [B3] Bitwarden, Linux standard deployment: https://bitwarden.com/help/install-on-premise-linux/
- [B4] Bitwarden, Encrypted data: https://bitwarden.com/help/vault-data/
- [B5] Bitwarden, Zero-knowledge encryption white paper: https://bitwarden.com/resources/zero-knowledge-encryption-white-paper/
- [B6] Bitwarden, Log in with passkeys: https://bitwarden.com/help/login-with-passkeys/
- [B7] Bitwarden, Autofill passkeys: https://bitwarden.com/help/storing-passkeys/
- [B8] Bitwarden, Compliance, audits and certifications: https://bitwarden.com/help/is-bitwarden-audited/
- [V1] Vaultwarden README: https://github.com/dani-garcia/vaultwarden
- [V2] Vaultwarden discussion, login with passkeys: https://github.com/dani-garcia/vaultwarden/discussions/4236 (see also #4250, #6431)
- [P1] Proton Pass security: https://proton.me/pass/security
- [P2] Proton Pass vs Bitwarden: https://proton.me/pass/alternatives/bitwarden-alternative
- [P3] Proton Pass passkeys: https://proton.me/pass/passkeys and https://proton.me/support/pass-use-passkeys
- [P4] Proton Pass for Business security: https://proton.me/business/pass/security
- [K1] KeePassXC user guide (license): https://keepassxc.org/docs/KeePassXC_UserGuide
- [K2] KeePassXC documentation and FAQ: https://keepassxc.org/docs/
- [K3] KeePassXC 2.7.7 release notes (passkeys): https://keepassxc.org/blog/2024-03-10-2.7.7-released/
- [K4] KeePassXC security reviews: https://keepassxc.org/assets/pdf/Synacktiv-ANSSI-CSPN-KeePassXC-RTE-v1.3.pdf

## Roadmap

The direction is set in [ADR 0002](adr/0002-product-direction.md): KeyCrypt is the verifiable,
readable password manager for self-hosters and families. It invests in verification, the
independent audit, self-hosting and families, and doesn't build native apps. Roughly in order:

1. **An independent security review** of the cryptography, server actions and extension, starting
   from the [review pack](security-review.md).
2. **Deployments that match the published build**: build once in CI, deploy that output, and sign
   the release manifest and the Docker image. Today Vercel's hosted build of a tagged commit
   differs from the CI build that the manifest hashes.
3. **Vault integrity against a malicious server**: per-item versions in the AAD and an
   authenticated list of a vault's items, so rollback, withholding and metadata changes are
   detected (threat model, "Future work"). Alongside it, **vault-key rotation** and **signed
   shares**, so a recipient can verify who sent an item.
4. **Families**: shared vaults with owner, editor and viewer roles, then **emergency access** (a
   trusted contact can request access after a waiting period).
5. **For operators**: an admin page for users and configuration health, and importers for
   Bitwarden encrypted exports and KeePass databases.
6. **Mobile web**: a vault that works well on phones (navigation, touch targets, an install
   prompt) as a web app and PWA.
7. **File attachments**: encrypted files on items, with streaming encryption and quotas.
8. **More maintainers**, so security reports and releases don't depend on one person.

Not planned: native mobile apps and mobile autofill. Storing passkeys for websites (as a passkey
provider in the browser extension) is not on the roadmap for now and may be reconsidered after the
audit.
