# Launch drafts (not posted)

Drafts for you to edit. Nothing here has been posted anywhere. They describe v0.3.0; check every
claim against the release on the day, and fill in the bracketed parts.

Before posting:

- [x] v0.3.0 is tagged and its GitHub Release has `build-manifest.sha256.json`.
- [ ] The Docker image `ghcr.io/kanishksharma04/keycrypt:0.3.0` is on GHCR (amd64 and arm64).
- [ ] `pnpm verify:deployment https://keycrypt-woad.vercel.app` matches the release manifest.
      **It doesn't yet:** Vercel's build of the tagged commit produces different chunk files from
      the GitHub Actions build that made the manifest (checked on v0.3.0: 80 missing, 22 extra).
      Until builds are reproducible across both, don't claim the demo verifies; self-hosters can
      still verify a build they made themselves.
- [ ] The demo has your operator name and contact (`OPERATOR_NAME`, `OPERATOR_CONTACT`) on
      `/terms` and `/privacy`. It already shows the demo banner and is invite-only, so strangers
      can't create accounts; link the repo, not the demo, unless you hand out the invite code.
- [ ] Model training is off for the Vercel team hosting the demo (Team Settings → Model Training;
      the Hobby plan has it on by default).
- [x] `/.well-known/security.txt` (expires 2027-11-14) and SECURITY.md are current, and GitHub
      private vulnerability reporting is on, so the contact link works.
- [ ] You ran the sign-in checklist from CLAUDE.md by hand on the demo after the Auth.js upgrade.
- [ ] You added real resource figures to the r/selfhosted post (idle RAM, image size).
- [ ] You have a few hours free to answer comments.

---

## Show HN

**Title** (under 80 characters):

> Show HN: KeyCrypt – a small, self-hostable zero-knowledge password manager

**URL:** https://github.com/kanishksharma04/KeyCrypt

**Text:**

> Hi HN, I built KeyCrypt, an open-source (MIT) password manager that you can self-host with one
> `docker compose up`. Vaults are encrypted in the browser, so the server stores only ciphertext.
>
> The crypto, briefly: Argon2id (64 MiB, t=3) turns your master password into a key-encryption key
> that wraps a random AES-256-GCM vault key. Every item, including its name, is encrypted with
> associated data that binds it to its own row (user, item id, type), so the server can't swap
> ciphertexts between items. There's a recovery key (HKDF-wrapped copy of the vault key),
> optional passkey sign-in and passkey unlock (WebAuthn PRF), read-only sharing between users
> (ECDH P-256), TOTP, a browser extension, and an installable offline read-only copy.
> I wrote up how it works in plain English here:
> https://github.com/kanishksharma04/KeyCrypt/blob/main/docs/blog/how-keycrypt-encrypts-your-vault.md
>
> What it isn't: it hasn't been audited, it has one maintainer, and there's no native mobile app.
> Like every web-based password manager, it trusts the JavaScript the server sends. Each release
> publishes SHA-256 hashes of every file the app serves (all of `/_next/static`, including the
> unlock page's code and the Argon2id worker, plus the service worker), and a script downloads
> each one from a deployment and compares them. That shows a server is serving the published
> build; it doesn't help if the build itself is compromised. The threat model lists what's not
> covered, including rollback of items by a malicious server, shares whose sender isn't
> authenticated, and the vault key not being rotated when you change your master password.
>
> For reviewers there's a review pack with invariants, data flows and deterministic test vectors
> for every construction:
> https://github.com/kanishksharma04/KeyCrypt/blob/main/docs/security-review.md. I'd especially
> like feedback on the key hierarchy and the sharing design.
>
> Why build another one? I wanted something small enough to read in an afternoon and run on a
> cheap VPS, with the design written down. Happy to answer questions.

**Notes for you:**

- HN dislikes marketing language; keep "first", "most secure", "military-grade" out.
- Expect: "why not Bitwarden/Vaultwarden?" Answer with who KeyCrypt is for (small, readable,
  self-hostable) and the sourced comparison in `docs/positioning.md`, without knocking them.
- Expect: "web crypto is broken because the server serves the JS". Agree, point to the threat
  model and build verification, and don't oversell it: verification shows what _you_ were served
  when you checked, not what someone else gets.
- Expect questions about the two passwords (account and master). ADR 0001 explains why, and
  passkeys can replace both for everyday use.
- The demo is invite-only. Link the repo; if you link the demo, say sign-ups need an invite.

---

## r/selfhosted

**Title:**

> KeyCrypt: a small zero-knowledge password manager you can run with Docker Compose (MIT, Postgres, multi-arch image)

**Flair:** Release (or whatever the subreddit's current equivalent is)

**Text:**

> I've been building KeyCrypt, a self-hostable password manager, and it's at a point where I'd like
> other self-hosters to try it.
>
> **Running it**
>
> ```bash
> # docker-compose.yml from the repo; AUTH_SECRET and POSTGRES_PASSWORD in .env
> docker compose up -d --wait
> ```
>
> There's a step-by-step guide covering HTTPS with Caddy, Traefik or nginx, every setting,
> backups and upgrades: https://github.com/kanishksharma04/KeyCrypt/blob/main/docs/self-hosting.md
>
> - Image: `ghcr.io/kanishksharma04/keycrypt` (amd64 and arm64; tags `0.3.0`, `0.3`, `latest`),
>   with provenance and an SBOM attached.
> - Needs PostgreSQL 16 (bundled in the compose file). Migrations run when the container starts.
> - Resource use: [idle RAM of the app container] and [image size], plus PostgreSQL. Argon2id
>   runs in the browser, so unlocking costs the server nothing.
> - HTTPS is required beyond localhost (browsers only allow Web Crypto on secure origins), so put
>   it behind a reverse proxy. Set `TRUSTED_IP_HEADER` to the header your proxy overwrites with
>   the client IP, so rate limits see real addresses (the guide has config for all three).
> - For a family or private instance, `SIGNUPS=invite` (with an invite code) or `SIGNUPS=closed`.
> - Single container is fine; rate limits are kept in memory (bounded) unless you add Upstash.
> - No telemetry, no analytics. The only outbound request is the opt-in Have I Been Pwned check
>   (k-anonymity, first 5 hex chars of a SHA-1).
>
> **What you get:** logins (with password history and TOTP), notes, API keys, Wi-Fi passwords,
> authenticator codes, SSH keys, payment cards, identities; folders; Trash; encrypted export and
> imports from Bitwarden, 1Password, LastPass and Chrome; passkeys; read-only sharing; a browser
> extension (Chrome/Firefox, built for your own server's URL for now); an installable offline
> read-only copy.
>
> **Security model:** everything is encrypted in the browser (Argon2id → wrapped AES-256-GCM
> vault key; item names encrypted too). The server, and you as its operator, can't read vaults,
> which also means you can't recover a user's vault if they lose their master password and
> recovery key. It's not audited and has one maintainer, so weigh that before moving your main
> vault. The threat model is in the repo, including what it doesn't cover.
>
> **Backups:** `scripts/backup.sh` writes a gzipped, timestamped `pg_dump` and keeps the newest 14;
> `scripts/restore.sh` restores one in a single transaction. Keep your `.env` too, and have users
> keep encrypted exports.
>
> Repo: https://github.com/kanishksharma04/KeyCrypt. Feedback and issues welcome, especially from
> anyone who runs it behind an unusual reverse proxy.

**Notes for you:**

- r/selfhosted asks for clear install steps and resource use; replace the bracketed figures with
  numbers from your own instance (`docker image ls`, `docker stats --no-stream`) before posting.
- Check the subreddit's current self-promotion rules on the day.
