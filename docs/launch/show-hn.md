# Launch drafts (not posted)

Drafts for you to edit. Nothing here has been posted anywhere. Check every claim against the
current release before posting, and fill in the bracketed parts.

Before posting:

- [ ] A release (e.g. v0.3.0) is tagged, its GitHub Release has `build-manifest.sha256.json`, and
      the Docker image is on GHCR.
- [ ] The demo instance is up, and you're comfortable with strangers creating accounts on it (or
      link only the repo).
- [ ] `/.well-known/security.txt` and SECURITY.md are current.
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
> I wrote up how it works in plain English here: [link to docs/blog/how-keycrypt-encrypts-your-vault.md]
>
> What it isn't: it hasn't been audited, it has one maintainer, and there's no native mobile app.
> Like every web-based password manager, it trusts the JavaScript the server sends. Each release
> publishes SHA-256 hashes of the served scripts with a script to check a deployment against
> them, but that doesn't help if the build itself is compromised. The threat model lists
> what's not covered, including rollback of items by a malicious server.
>
> For reviewers there's a review pack with invariants, data flows and deterministic test vectors
> for every construction: [link to docs/security-review.md]. I'd especially like feedback on the
> key hierarchy and the sharing design.
>
> Why build another one? I wanted something small enough to read in an afternoon and run on a
> cheap VPS, with the design written down. Happy to answer questions.

**Notes for you:**

- HN dislikes marketing language; keep "first", "most secure", "military-grade" out.
- Expect: "why not Bitwarden/Vaultwarden?" Answer with who KeyCrypt is for (small, readable,
  self-hostable) and a factual comparison, without knocking them.
- Expect: "web crypto is broken because the server serves the JS". Agree, point to the threat
  model and build verification, and don't oversell it.
- Don't post the demo URL if sign-ups there would cost you money or moderation time.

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
> ```yaml
> # docker-compose.yml from the repo; put AUTH_SECRET and POSTGRES_PASSWORD in .env
> docker compose up -d --wait
> ```
>
> - Image: `ghcr.io/kanishksharma04/keycrypt` (amd64 and arm64; tags `0.3.0`, `0.3`, `latest`),
>   with provenance and an SBOM attached.
> - Needs PostgreSQL 16 (bundled in the compose file). Migrations run when the container starts.
> - HTTPS is required beyond localhost (browsers only allow Web Crypto on secure origins), so put
>   it behind Caddy/Traefik/nginx.
> - Single container is fine; rate limits are in memory unless you add Upstash.
> - No telemetry, no analytics. The only outbound request is the opt-in Have I Been Pwned check
>   (k-anonymity, first 5 hex chars of a SHA-1).
>
> **What you get:** logins (with password history and TOTP), notes, API keys, Wi-Fi passwords,
> authenticator codes, SSH keys, payment cards, identities; folders; encrypted export and imports
> from Bitwarden, 1Password, LastPass and Chrome; passkeys; read-only sharing; a browser extension
> (Chrome/Firefox); an installable offline read-only copy.
>
> **Security model:** everything is encrypted in the browser (Argon2id → wrapped AES-256-GCM
> vault key; item names encrypted too). The server, and you as its operator, can't read vaults,
> which also means you can't recover a user's vault if they lose their master password and
> recovery key. It's not audited and has one maintainer, so weigh that before moving your main
> vault. The threat model is in the repo, including what it doesn't cover.
>
> **Backups:** `pg_dump` the database volume, and keep encrypted exports.
>
> Repo: https://github.com/kanishksharma04/KeyCrypt. Feedback and issues welcome, especially from
> anyone who runs it behind an unusual reverse proxy.

**Notes for you:**

- r/selfhosted asks for clear install steps and resource use; add RAM/CPU figures from your own
  instance ([idle memory], [image size]) before posting.
- Check the subreddit's current self-promotion rules on the day.
