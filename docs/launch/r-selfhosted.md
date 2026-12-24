# r/selfhosted: draft post, facts and checklist for v0.5.1 (not posted)

**Status: not posted.** The draft below was checked against release `v0.5.1` (commit `5c6e699`) on
10 December 2026. See also [show-hn.md](show-hn.md) (the crypto facts and the verification
evidence are there).

**Read the subreddit's rules on the day, before posting.** Reddit refused automated reads of
r/selfhosted's rules (HTTP 403), so nothing here says what they are. In particular, check for a
rule about posts or projects made with AI tools: this draft was written with an AI assistant, so
disclose that or rewrite it in your own words if the rules ask. Also check self-promotion rules,
which days new projects may be posted, and flair.

## Before posting

- [ ] Rules read on the day (self-promotion, which day new projects may be posted, flair, AI
      disclosure), and the draft rewritten or disclosed as they require.
- [ ] Real resource figures from your own instance, filled in below and in the draft's `[…]`
      placeholders (`docker image ls`, `docker stats --no-stream` after a few minutes idle).
- [ ] The demo names its operator (`OPERATOR_NAME`, `OPERATOR_CONTACT`), as in
      [show-hn.md](show-hn.md).
- [ ] A few hours free to answer comments, especially about reverse proxies.

## Draft post

**Title:** KeyCrypt: a self-hosted password manager that encrypts vaults in the browser, with
builds you can verify (MIT, Docker + Postgres)

**Body:**

> I've been building KeyCrypt, an open-source password manager for self-hosters and families, and
> v0.5.1 is out. It's one container plus PostgreSQL, and the server never sees your vault in plain
> text.
>
> **Running it**
>
> - `docker compose up -d --wait` with the repo's `docker-compose.yml`, plus `AUTH_SECRET` and
>   `POSTGRES_PASSWORD` in `.env`. Migrations run when the container starts.
> - Image: `ghcr.io/kanishksharma04/keycrypt` (amd64 and arm64; tags `0.5.1`, `0.5`, `latest`),
>   signed with cosign, with SLSA provenance and an SBOM.
> - It needs HTTPS beyond localhost, because browsers only allow Web Crypto on secure origins. The
>   self-hosting guide covers Caddy, Traefik and nginx, and `TRUSTED_IP_HEADER` makes rate limits
>   see real client IPs.
> - Sign-ups can be invite-only or closed. SMTP is optional; without it, the vault's recovery key
>   still works.
> - Resources: about 162 MiB compressed image download (amd64), […] on disk, […] RAM idle.
>   Unlocking costs the server nothing, because key derivation runs in the browser.
> - No telemetry or analytics. The only outside request is an opt-in Have I Been Pwned check,
>   which sends just the first 5 characters of a hash.
> - `/api/health` for uptime monitors, and an `/admin` page with account records and configuration
>   health (never vault data).
>
> **What's in it**
>
> - Logins (with TOTP codes and password history), secure notes, API keys, Wi-Fi passwords,
>   authenticator keys, SSH keys, cards and identities, plus folders, favourites and a 30-day
>   Trash.
> - Import from Bitwarden (including password-protected exports), KeePass/KeePassXC `.kdbx`,
>   1Password, LastPass and Chrome/Edge. Files are parsed in the browser and never uploaded, and
>   there's a migration guide for each.
> - Passkeys for sign-in, and optionally for unlocking the vault. TOTP two-factor.
> - Read-only sharing between users, and shared family vaults with owner, editor and viewer roles.
> - A browser extension for Chrome and Firefox that you point at your own server (not in the
>   stores yet; you build it from the repo).
> - An installable web app with an encrypted, read-only offline copy.
> - Backup and restore scripts (`pg_dump`, keeps the last 14).
>
> **How the encryption works, briefly**
>
> - Argon2id in the browser turns your master password into a key, which unwraps a random
>   AES-256-GCM vault key. Item names are encrypted too.
> - As the operator, you can't read anyone's vault. That also means you can't recover it if a user
>   loses both their master password and their recovery key.
> - The server does see item types, counts, sizes, timestamps, folder membership, who shares with
>   whom, and an activity log with IPs (kept 180 days by default; `AUDIT_RETENTION_DAYS` changes
>   it).
> - Each release publishes signed hashes of every file the app serves, and
>   `pnpm verify:deployment <url>` checks that a deployment serves exactly that build.
>
> **What it isn't (please weigh this)**
>
> - **Not audited yet.** An audit request is out, and the crypto code is frozen for new features
>   until the report.
> - **One maintainer.**
> - No native mobile app and no mobile autofill.
> - Like any web-based password manager, it trusts the JavaScript the server sends. Build
>   verification narrows that but doesn't remove it.
>
> I'd suggest trying it alongside your current password manager rather than moving your main vault
> on day one. The threat model lists what isn't covered.
>
> Repo, docs and self-hosting guide: https://github.com/kanishksharma04/KeyCrypt
>
> I'd especially like to hear how it behaves behind your reverse proxy, how the imports went for
> you, and whether two passwords (account and master) put you off. That last one is an open
> decision, and launch feedback will settle it
> ([ADR 0006](../adr/0006-one-password-or-two.md)).

Only link the demo once `OPERATOR_NAME` and `OPERATOR_CONTACT` are set on Vercel; until then its
privacy page says no contact details are configured.

## Running it (checked)

- `docker compose up -d --wait` with the repo's `docker-compose.yml`; `AUTH_SECRET` and
  `POSTGRES_PASSWORD` in `.env`. Step-by-step guide covering HTTPS with **Caddy, Traefik or nginx**,
  every setting, backups and upgrades: [docs/self-hosting.md](../self-hosting.md).
- Image: `ghcr.io/kanishksharma04/keycrypt`, `linux/amd64` and `linux/arm64`, tags `0.5.1`, `0.5`
  and `latest`; signed with cosign, with SLSA provenance and an SPDX SBOM attached.
- PostgreSQL 16 is bundled in the compose file. Migrations run when the container starts
  (`docker-entrypoint.sh`, `prisma migrate deploy`).
- HTTPS is required beyond localhost (browsers allow Web Crypto only on secure origins), so it goes
  behind a reverse proxy. `TRUSTED_IP_HEADER` names the header the proxy overwrites with the
  client IP, so rate limits see real addresses.
- Private instances: `SIGNUPS=invite` (with `SIGNUP_INVITE_CODE`, at least 12 characters) or
  `SIGNUPS=closed`.
- Single container is fine: rate limits are kept in memory, bounded at 50,000 keys
  (`src/lib/rate-limit.ts`), unless Upstash Redis is configured for several instances.
- Email (SMTP) is optional. Without it, new accounts are verified at sign-up and "Forgot
  password?" is hidden; the vault's own recovery key still works.
- `ADMIN_EMAILS` gives your account an operator page (`/admin`): account records and configuration
  health, never vault data.
- No telemetry, analytics or ads. The only request to another origin is the opt-in Have I Been
  Pwned check (k-anonymity: the first 5 hex characters of a SHA-1, with padding).
- Health endpoint `/api/health` for uptime monitors.

## Resource use

| What                     | Figure                                                                                       |
| ------------------------ | -------------------------------------------------------------------------------------------- |
| Image download (`amd64`) | 162.5 MiB compressed (17 layers, from the registry manifest of `0.5.0`; recheck for `0.5.1`) |
| Image size on disk       | **[fill in from `docker image ls`]**                                                         |
| App container RAM, idle  | **[fill in from `docker stats --no-stream`]**                                                |
| Server cost of an unlock | None: Argon2id (64 MiB) runs in the user's browser                                           |

## What you get (checked)

- Item types: logins (with password history and TOTP codes), secure notes, API keys, Wi-Fi
  passwords, authenticator keys, SSH keys (fingerprints computed in the browser), payment cards,
  identities. Folders, favourites, Trash (purged after 30 days).
- Imports: Bitwarden (JSON, password-protected JSON, CSV), KeePass/KeePassXC (`.kdbx`), 1Password
  (CSV), LastPass (CSV), Chrome/Edge (CSV) and KeyCrypt's own encrypted export. All parsed and
  decrypted in the browser.
- Encrypted export (Argon2id-protected file) and a plain CSV export behind a password check.
- Passkeys for sign-in and, optionally, vault unlock; TOTP two-factor sign-in.
- Read-only sharing between users, and shared family vaults with roles.
- Browser extension for Chrome and Firefox that asks which KeyCrypt server to use (not in the
  stores yet; build it from the repo).
- Installable app with an encrypted offline read-only copy.

## Security model, in brief

- Encrypted in the browser: Argon2id → a wrapped AES-256-GCM vault key; item names encrypted too.
  The server, and you as its operator, can't read vaults, which also means you can't recover a
  user's vault if they lose both their master password and their recovery key.
- What the server can see: item types, counts, sizes, timestamps, favourites, folder membership,
  who shares with whom, and the activity log (IP addresses and browsers).
- Not audited, one maintainer: say so, so people can weigh it before moving a main vault. The
  [threat model](../threat-model.md) lists what isn't covered.

## Backups

`scripts/backup.sh` writes a gzipped, timestamped `pg_dump` and keeps the newest 14;
`scripts/restore.sh` restores one in a single transaction. Keep `.env` too (it holds
`AUTH_SECRET` and, if two-factor sign-in is on, `TOTP_ENCRYPTION_KEY`), and have users keep
encrypted exports.
