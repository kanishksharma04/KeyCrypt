# r/selfhosted: facts and checklist for v0.5.0 (not posted)

**Status: not posted.** Checked against release `v0.5.0` (commit `4cd115b`) on 9 December 2026.
See also [show-hn.md](show-hn.md) (the crypto facts and the verification evidence are there).

**Read the subreddit's rules yourself before posting, and write the post in your own words.**
Reddit refused automated reads of r/selfhosted's rules, so nothing here says what they are: check
them on the day, including any rule about self-promotion, posting days for new projects, flair, or
projects and posts made with AI tools. This file holds facts to draw on, not post text.

## Before posting

- [ ] Rules read on the day (self-promotion, which day new projects may be posted, flair, AI
      disclosure).
- [ ] Real resource figures from your own instance, filled in below (`docker image ls`,
      `docker stats --no-stream` after a few minutes idle).
- [ ] The demo names its operator (`OPERATOR_NAME`, `OPERATOR_CONTACT`), as in
      [show-hn.md](show-hn.md).
- [ ] A few hours free to answer comments, especially about reverse proxies.

## Running it (checked)

- `docker compose up -d --wait` with the repo's `docker-compose.yml`; `AUTH_SECRET` and
  `POSTGRES_PASSWORD` in `.env`. Step-by-step guide covering HTTPS with **Caddy, Traefik or nginx**,
  every setting, backups and upgrades: [docs/self-hosting.md](../self-hosting.md).
- Image: `ghcr.io/kanishksharma04/keycrypt`, `linux/amd64` and `linux/arm64`, tags `0.5.0`, `0.5`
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

| What                     | Figure                                                                  |
| ------------------------ | ----------------------------------------------------------------------- |
| Image download (`amd64`) | 162.5 MiB compressed (17 layers, from the registry manifest of `0.5.0`) |
| Image size on disk       | **[fill in from `docker image ls`]**                                    |
| App container RAM, idle  | **[fill in from `docker stats --no-stream`]**                           |
| Server cost of an unlock | None: Argon2id (64 MiB) runs in the user's browser                      |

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
