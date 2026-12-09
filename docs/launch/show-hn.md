# Show HN: facts and checklist for v0.5.0 (not posted)

**Status: not posted.** Nothing in `docs/launch/` has been posted or submitted anywhere. Checked
against release `v0.5.0` (commit `4cd115b`) on 9 December 2026. Other launch notes:
[r-selfhosted.md](r-selfhosted.md), [awesome-selfhosted.md](awesome-selfhosted.md).

**Write the post yourself.** Hacker News's guidelines say: "Please don't put generated text in HN
posts. ... HN is for sharing between humans. For the same reason, please don't automate posting."
So this file holds checked facts, the venue's rules and likely questions, not post text. Use them
as notes and write the title and text in your own words.

## Show HN rules that apply

From [news.ycombinator.com/showhn.html](https://news.ycombinator.com/showhn.html) and the
[guidelines](https://news.ycombinator.com/newsguidelines.html), read on 9 December 2026:

- The title begins with "Show HN". No uppercase for emphasis, exclamation points or claims about
  how great it is; don't editorialise.
- "The project must be something you've worked on personally and which you're around to discuss."
- "Please make it easy for users to try your thing out, ideally without barriers such as signups
  or emails." The demo is invite-only, so the honest "try it" path is `docker compose up` (see
  the facts below), or handing out the invite code.
- "New features and upgrades ("Foo 1.3.1 is out") generally aren't substantive enough": post once,
  for the project, not per release.
- Don't ask anyone to upvote or comment, and don't delete and repost.

## Before posting

- [x] `v0.5.0` is tagged, and its GitHub Release has `build-manifest.sha256.json` and its Sigstore
      bundle `build-manifest.sha256.json.sigstore.json`.
- [x] The Docker image `ghcr.io/kanishksharma04/keycrypt:0.5.0` is on GHCR for `linux/amd64` and
      `linux/arm64` (also tagged `0.5` and `latest`), signed with cosign, with SLSA provenance
      and an SBOM (`.github/workflows/docker-publish.yml`). Checked through the registry API.
- [x] **The demo serves the published build.** `pnpm verify:deployment` against the production
      URL with the v0.5.0 release manifest, 9 December 2026:

  ```
  ✓ build ID: deployment 4cd115b228ceb4ac3c438af266a9179e2b654b8a, manifest 4cd115b228ceb4ac3c438af266a9179e2b654b8a (KeyCrypt 0.5.0)
    fetched 97 files listed in the manifest
    /: 15 scripts
    /auth/signin: 18 scripts
    /auth/signup: 17 scripts
    /offline: 17 scripts
    /privacy: 12 scripts
    /terms: 12 scripts

  MATCH: all 97 files match build 4cd115b228ceb4ac3c438af266a9179e2b654b8a, and the pages load nothing else.
  ```

  The manifest's signature was checked too, by the Release workflow's own
  `verify-deployment.mjs --verify-signature` step (run 51517872622). Locally it ran without
  `--verify-signature` because cosign isn't installed here; run that yourself with cosign
  before quoting it (the commands are in [docs/verifying-builds.md](../verifying-builds.md)).
  Since 0.4.0 production is deployed only by the release workflow, from the files it hashed,
  which is why this now matches (it didn't on v0.3.0).

- [x] The demo shows the demo banner and asks for an invite code at sign-up (`DEMO_MODE`,
      `SIGNUPS=invite`; checked on the live site).
- [x] `/.well-known/security.txt` (expires 2027-11-14) and SECURITY.md are current, and GitHub
      private vulnerability reporting is on.
- [ ] **The demo names its operator.** `/privacy` and `/terms` still say "no contact details have
      been configured": set `OPERATOR_NAME` and `OPERATOR_CONTACT` on Vercel and redeploy.
- [ ] Model training is off for the Vercel team hosting the demo (Team Settings → Model Training;
      the Hobby plan has it on by default).
- [ ] You ran CLAUDE.md's sign-in checklist by hand on the demo (sign up, verify email, sign in with
      the right and a wrong password and an unverified email, sign out, unlock the vault).
- [ ] You have a few hours free to answer comments.

## Facts you can use (checked against the code)

**What it is.** An MIT-licensed password manager for self-hosters and families
([ADR 0002](../adr/0002-product-direction.md)); Next.js and PostgreSQL; one container plus
Postgres (`docker-compose.yml`).

**The crypto** (all in `src/lib/crypto`, about 2,060 code lines, frozen for features until the
audit report):

- Argon2id (64 MiB, t=3, p=1) in the browser turns the master password into a key-encryption key
  that wraps a random AES-256-GCM vault key. The server stores only the wrapped key.
- Every item, name included, is encrypted with associated data binding it to its row
  (`kc:v2|user|item id|type`), so a server can't swap ciphertexts between items or users.
- A recovery key (128-bit, HKDF) wraps a second copy of the vault key; passkey unlock uses the
  WebAuthn PRF extension the same way. Passkeys can also be used to sign in.
- The vault key can be rotated (Settings → Vault key): every item, folder name and the sharing key
  re-encrypted in one transaction.
- Read-only sharing between users (ECDH P-256, signed by the sender with ECDSA P-256; key
  fingerprints to compare out of band) and shared family vaults with owner, editor and viewer
  roles ([ADR 0005](../adr/0005-shared-vaults-and-emergency-access.md)).
- A vault manifest, encrypted under the vault key, lists every item's ciphertext hash; the web app
  and the browser extension warn when the server hides, rolls back or changes an item
  ([ADR 0003](../adr/0003-vault-integrity.md)).
- Plain-English explainer: [docs/blog/how-keycrypt-encrypts-your-vault.md](../blog/how-keycrypt-encrypts-your-vault.md).

**Checking what you're served.** Each release publishes SHA-256 hashes of every file the app
serves, signed with Sigstore; `pnpm verify:deployment <url>` downloads each one and compares. The
demo matches v0.5.0 (above). This shows a deployment serves the published build when you check; it
doesn't help if the build itself is compromised ([docs/verifying-builds.md](../verifying-builds.md)).

**For reviewers.** [docs/security-review.md](../security-review.md) (invariants, key hierarchy,
data flows, known limitations, suggested questions), deterministic test vectors from an independent
reference implementation ([docs/test-vectors.json](../test-vectors.json)), and the
[threat model](../threat-model.md).

**What it isn't** (say this up front):

- Not audited. An audit request is out, pinned to v0.5.0; there's no report yet.
- One maintainer.
- No native mobile app and no mobile autofill (web app, installable, with an offline read-only
  copy).
- Like every web-based password manager it trusts the JavaScript the server sends; build
  verification narrows this but doesn't remove it.
- The browser extension (Chrome, Firefox) isn't in the stores yet; it can be built from the repo
  and pointed at any KeyCrypt server.
- The vault manifest detects but doesn't prevent; it doesn't cover shared vaults, timestamps or
  vaults the server changed before their first manifest (trust on first use). Removing a member
  from a shared vault doesn't re-key it.

## Questions to expect

- **"Why not Bitwarden or Vaultwarden?"** Who it's for: small, readable, self-hostable, with the
  design written down. [docs/positioning.md](../positioning.md) has a sourced comparison; don't
  knock the others, they're more mature.
- **"Web crypto is broken because the server serves the JS."** Agree; point to the threat model and
  build verification, and don't oversell it: verification shows what _you_ were served when you
  checked, not what someone else gets.
- **"Two passwords?"** [ADR 0001](../adr/0001-account-and-master-password.md) explains the account
  and master passwords; passkeys can replace both for everyday use.
- **"Has it been audited?"** No. The request for proposals and the reviewer's guide are public
  ([docs/audit/](../audit/)); crypto features are frozen until the report.
- **"Can I try it?"** `docker compose up -d --wait` locally (HTTPS is only needed beyond
  localhost); the demo needs an invite code.

Keep marketing words out: no "first", "most secure", "military-grade".
