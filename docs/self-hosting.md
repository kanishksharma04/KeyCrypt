# Self-hosting KeyCrypt

This guide takes you from an empty server to a running KeyCrypt instance behind HTTPS, then
covers backups, restores and upgrades. Everything here uses the published Docker image and the
`docker-compose.yml` in this repository: one app container and one PostgreSQL 16 container.

KeyCrypt encrypts vaults in the browser, so you, as the operator, can't read anyone's vault, and
neither can a backup. That also means you can't recover a vault for someone who loses both their
master password and their recovery key.

## Contents

1. [Requirements](#1-requirements)
2. [Quick start](#2-quick-start)
3. [HTTPS and a reverse proxy](#3-https-and-a-reverse-proxy)
4. [Settings](#4-settings)
5. [Scheduled jobs](#5-scheduled-jobs)
6. [Backups](#6-backups)
7. [Restoring a backup](#7-restoring-a-backup)
8. [Upgrades](#8-upgrades)
9. [Troubleshooting](#9-troubleshooting)

## 1. Requirements

- A Linux server (`amd64` or `arm64`) with **Docker Engine and Docker Compose v2**
  (`docker compose version` should work).
- A **domain name** pointing at the server, and a **reverse proxy that serves HTTPS** (Caddy,
  Traefik or nginx, examples below). Browsers only allow the Web Crypto API, which does all of
  KeyCrypt's encryption, on `https://` pages or `localhost`. Over plain `http://` on any other
  address the app can't create or unlock a vault.
- Optional: an SMTP account for email verification and password reset.

**Resource use** (one app container plus PostgreSQL):

| Measure                    | Value                                                                  |
| -------------------------- | ---------------------------------------------------------------------- |
| Image size (`linux/amd64`) | **[NOT MEASURED YET: fill in from `docker image ls`]**                 |
| Idle memory, app container | **[NOT MEASURED YET: fill in from `docker stats --no-stream`]**        |
| Idle memory, PostgreSQL    | **[NOT MEASURED YET: fill in from `docker stats --no-stream`]**        |
| Memory while unlocking     | None extra on the server: Argon2id (64 MiB) runs in the user's browser |

## 2. Quick start

```bash
mkdir -p /srv/keycrypt && cd /srv/keycrypt

# The compose file and the backup scripts, from the version you want to run:
VERSION=v0.3.0
BASE=https://raw.githubusercontent.com/kanishksharma04/KeyCrypt/$VERSION
curl -fsSLO "$BASE/docker-compose.yml"
mkdir -p scripts
curl -fsSL "$BASE/scripts/backup.sh" -o scripts/backup.sh
curl -fsSL "$BASE/scripts/restore.sh" -o scripts/restore.sh
chmod +x scripts/*.sh
```

Create `.env` next to `docker-compose.yml`, readable only by you (`chmod 600 .env`):

```bash
AUTH_SECRET=...                       # openssl rand -base64 32
POSTGRES_PASSWORD=...                 # openssl rand -base64 24
KEYCRYPT_IMAGE=ghcr.io/kanishksharma04/keycrypt:0.3.0   # pin a version
APP_URL=https://vault.example.com     # the public https:// address
APP_PORT=127.0.0.1:3000               # only the reverse proxy can reach the app
TRUSTED_IP_HEADER=x-real-ip           # see section 3
TOTP_ENCRYPTION_KEY=...               # optional, enables two-factor sign-in: openssl rand -base64 32
OPERATOR_CONTACT=you@example.com      # optional, shown on /privacy and /terms
```

Start it:

```bash
docker compose up -d --wait
```

`--wait` returns once the database is ready, migrations have run and the app answers. Then set up
the reverse proxy (section 3), open `APP_URL`, create your account and set up your vault. If the
instance is only for you or your family, turn off open sign-ups afterwards (`SIGNUPS`, section 4).

To try it on your own machine without a proxy, leave out `APP_URL`, `APP_PORT` and
`TRUSTED_IP_HEADER` and open `http://localhost:3000`.

## 3. HTTPS and a reverse proxy

The proxy terminates TLS and forwards to `127.0.0.1:3000`. It must also tell the app the
client's IP address, because rate limits (sign-in, sign-up, passkeys) and the activity log use
it.

**Set it up so a client can't choose its own IP.** The proxy must _overwrite_ a header with the
address it saw, and `TRUSTED_IP_HEADER` must name that header, so the app reads nothing else
(`src/lib/client-ip.ts`). The examples below all set `X-Real-IP` and use
`TRUSTED_IP_HEADER=x-real-ip`. Without `TRUSTED_IP_HEADER` the app falls back to `X-Real-IP` and
then the last `X-Forwarded-For` entry; that is only safe if your proxy overwrites `X-Real-IP`,
which Caddy, for one, does not do unless told to. Keep `APP_PORT=127.0.0.1:3000` so nobody can
skip the proxy and send their own header.

### Caddy

Caddy gets and renews certificates by itself.

```caddyfile
vault.example.com {
	reverse_proxy 127.0.0.1:3000 {
		header_up X-Real-IP {remote_host}
	}
}
```

### nginx

With certificates from certbot (or any other ACME client):

```nginx
server {
    listen 443 ssl;
    http2 on;                      # nginx 1.25.1+; older versions: listen 443 ssl http2;
    server_name vault.example.com;

    ssl_certificate     /etc/letsencrypt/live/vault.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/vault.example.com/privkey.pem;

    # Imports send items in batches; leave room above the app's own limit.
    client_max_body_size 10m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;              # overwritten, never passed through
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}

server {
    listen 80;
    server_name vault.example.com;
    return 301 https://$host$request_uri;
}
```

### Traefik

If Traefik already runs in Docker on the same host, attach KeyCrypt to its network with a
`docker-compose.override.yml` next to `docker-compose.yml` (Compose reads it automatically).
Traefik sets `X-Real-Ip` to the client address itself. With Traefik in front, you can leave
`APP_PORT` unset and remove the published port, since Traefik reaches the app over the Docker
network.

```yaml
services:
  app:
    ports: !reset []
    networks: [default, traefik]
    labels:
      - traefik.enable=true
      - traefik.docker.network=traefik
      - traefik.http.routers.keycrypt.rule=Host(`vault.example.com`)
      - traefik.http.routers.keycrypt.entrypoints=websecure
      - traefik.http.routers.keycrypt.tls.certresolver=letsencrypt
      - traefik.http.services.keycrypt.loadbalancer.server.port=3000

networks:
  traefik:
    external: true
```

Use your own network, entrypoint and certificate resolver names. `!reset` needs Docker Compose
2.24 or later; with an older one, delete the `ports:` lines from `docker-compose.yml` instead.

### Check it

1. `curl -sI https://vault.example.com/auth/signin` shows `HTTP/2 200` and a
   `strict-transport-security` header.
2. Sign in, open **Settings → Recent activity**: the newest entry shows your real public IP.
3. Read your proxy config once more: the client-IP header must be **set from the connection**
   (`{remote_host}`, `$remote_addr`), never copied from the incoming request. The app can't tell
   a forwarded fake from a real address, so this is the part that keeps rate limits per client.
4. From another machine, `curl -m 5 http://<server-ip>:3000` must fail (the app isn't reachable
   except through the proxy).

## 4. Settings

All settings go in `.env`. After changing one, run `docker compose up -d --wait` to apply it.

| Variable                                                         | Needed         | What it does                                                                                                                                                                                                                                            |
| ---------------------------------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AUTH_SECRET`                                                    | yes            | Signs sessions and re-authentication cookies. `openssl rand -base64 32`. Changing it signs everyone out.                                                                                                                                                |
| `POSTGRES_PASSWORD`                                              | yes            | Password of the bundled PostgreSQL; the app's `DATABASE_URL` is built from it. Set it before the first start (the database keeps the first one).                                                                                                        |
| `APP_URL`                                                        | behind a proxy | The public `https://` address. Used for passkeys (they only work on this exact host) and email links. Default `http://localhost:3000`.                                                                                                                  |
| `APP_PORT`                                                       | no             | Where the app listens on the host. Default `3000` (all interfaces); use `127.0.0.1:3000` behind a proxy.                                                                                                                                                |
| `KEYCRYPT_IMAGE`                                                 | no             | The image to run. Default `ghcr.io/kanishksharma04/keycrypt:latest`; pin a version.                                                                                                                                                                     |
| `TRUSTED_IP_HEADER`                                              | behind a proxy | The one header your proxy overwrites with the client IP, e.g. `x-real-ip` (section 3).                                                                                                                                                                  |
| `SIGNUPS`                                                        | no             | `open` (default): anyone can sign up. `invite`: only with `SIGNUP_INVITE_CODE`. `closed`: nobody new; existing accounts keep working. Any other value counts as `closed`.                                                                               |
| `SIGNUP_INVITE_CODE`                                             | with `invite`  | The code people enter to sign up, at least 12 characters (`openssl rand -base64 15`). Change it to stop old invitations working.                                                                                                                        |
| `ADMIN_EMAILS`                                                   | no             | Your own account's email (comma-separate several): lets it open `/admin` to see accounts and configuration health and disable accounts, after confirming its password.                                                                                  |
| `TOTP_ENCRYPTION_KEY`                                            | no             | Enables two-factor sign-in: 32 random bytes, base64. Keep it with your backups: changing or losing it breaks existing 2FA codes (backup codes still work).                                                                                              |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM` | no             | Email verification and password reset. Without SMTP, new accounts are verified automatically, "Forgot password?" is hidden and `/auth/forgot-password` explains that resets need email.                                                                 |
| `OPERATOR_CONTACT`                                               | no             | How to reach you (email or `https://` URL), shown on `/privacy` and `/terms`.                                                                                                                                                                           |
| `OPERATOR_NAME`                                                  | no             | Your name or organisation, shown before the contact.                                                                                                                                                                                                    |
| `CRON_SECRET`                                                    | no             | Authorises `/api/cron/prune-audit` from your scheduler (section 5). At least 16 characters.                                                                                                                                                             |
| `AUDIT_RETENTION_DAYS`                                           | no             | How many days the activity log (with IP addresses and browsers) is kept, 7 to 365. Default 180. Shown on `/privacy`.                                                                                                                                    |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`             | no             | A shared rate-limit store. Limits are shared across instances only with it. Not needed for one app container (limits are kept in memory and reset on restart). Required if you run more than one app container, and on serverless hosts such as Vercel. |
| `DEMO_MODE`                                                      | no             | `1` on a public demo: every page says not to store real passwords.                                                                                                                                                                                      |
| `SKIP_MIGRATIONS`                                                | no             | `1` skips the automatic database migration at start-up (section 8).                                                                                                                                                                                     |

When the app starts, it logs any missing or malformed setting by name, never its value:
`docker compose logs app | head -20`. A malformed required setting stops it from starting.

### Email (SMTP)

KeyCrypt sends a few messages: the email-verification link at sign-up, password-reset links and
email-change confirmations. Any SMTP server or transactional email provider works. Create SMTP
credentials there, verify the domain (or single address) you send from, and set:

| Variable     | What it is                                                                                                                                    |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `SMTP_HOST`  | The provider's SMTP server name. Without it, nothing is sent.                                                                                 |
| `SMTP_PORT`  | `587` (STARTTLS, the default) or `465` (TLS from the start).                                                                                  |
| `SMTP_USER`  | The SMTP user name (some providers use a fixed name such as `apikey`).                                                                        |
| `SMTP_PASS`  | The SMTP password or API key. Treat it as a secret.                                                                                           |
| `EMAIL_FROM` | The sender, on a domain or address you verified with the provider. Without it mail is sent as `noreply@keycrypt.app`, which providers reject. |

For example (placeholder values):

```env
SMTP_HOST="smtp.mail-provider.example"
SMTP_PORT="587"
SMTP_USER="keycrypt-sender"
SMTP_PASS="the-smtp-password-from-your-provider"
EMAIL_FROM="KeyCrypt <vault@example.com>"
```

Restart (`docker compose up -d --wait`), then open the admin page and choose **Send a test email**:
it sends a fixed message to your own account's address. The page only says whether it worked;
if it didn't, the server log has the error code (for example `EAUTH` for wrong credentials or
`ECONNECTION` when the host or port can't be reached), never the password.

### The admin page

Set `ADMIN_EMAILS` to your account's email, sign in, and open `/admin` (also linked from
Settings → Operator). After confirming your account password you can see how many accounts there
are and who signed up recently, find an account by email and **disable** it (it can't sign in,
and its sessions end within a minute; its vault is kept) or re-enable it, check which optional
services are configured and when the daily cleanup job last ran, and send yourself a test email
([Email (SMTP)](#email-smtp)). Vault contents never appear there: they're encrypted in each
user's browser. Each change is recorded in your own activity log.
Sign-ups and the invite code stay environment settings (`SIGNUPS`, `SIGNUP_INVITE_CODE`): change
them and restart.

In production, **Configuration health** warns when any of these is missing: email delivery
(`SMTP_HOST`, and `EMAIL_FROM` once SMTP is set), `CRON_SECRET`, `ADMIN_EMAILS`, `OPERATOR_NAME`
and `OPERATOR_CONTACT` (or a contact that is neither an email address nor an `https://` URL), as
well as shared rate limits, `TOTP_ENCRYPTION_KEY` and an invite-only instance without an invite
code. It shows names and states only, never values. `pnpm check:env` and the start-up log list
the same settings as recommended.

Without Upstash, every rate limit (sign-in, sign-up, passkeys, password confirmation, two-factor
codes) is counted in each app instance's memory. With one container that's the whole server. On
Vercel each serverless function instance counts separately, so an attacker whose requests land on
several instances gets several times the limit: there, **Configuration health** warns that limits
are per instance and the server logs one `[rate-limit]` warning at start-up (names only). Set both
Upstash variables to share the limits.

## 5. Scheduled jobs

KeyCrypt deletes activity-log entries older than 180 days (or `AUDIT_RETENTION_DAYS`) and purges items that have been in the
Trash for 30 days. Without a scheduler it does this itself, at most once a day, when someone does
something that is logged. To run it on a fixed schedule, set `CRON_SECRET` in `.env`, restart
(`docker compose up -d --wait`) and add a cron job on the host (`crontab -e`):

```cron
# KeyCrypt: prune the activity log and the Trash every night at 03:17
17 3 * * * . /srv/keycrypt/.env && curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://vault.example.com/api/cron/prune-audit >/dev/null
```

Sourcing `.env` works when its values have no spaces or quotes (as generated above); otherwise
put the secret in the cron line itself. The job answers with the number of entries and items it
deleted; without the right secret it answers `401`.

## 6. Backups

**What to back up:**

- **The database**, with `scripts/backup.sh`: a gzipped `pg_dump`, named with the UTC time,
  written only for your user, checked for completeness, keeping the newest 14 by default.
- **`.env`**. Without `AUTH_SECRET` everyone has to sign in again; without `TOTP_ENCRYPTION_KEY`
  two-factor codes stop working; without `POSTGRES_PASSWORD` you can't start the bundled database
  on its old volume.

```bash
cd /srv/keycrypt
scripts/backup.sh                    # → ./backups/keycrypt-20261120T031700Z.sql.gz
KEEP=30 scripts/backup.sh /mnt/backup/keycrypt
```

Run it nightly from cron, and copy `backups/` somewhere off the server:

```cron
30 3 * * * cd /srv/keycrypt && scripts/backup.sh /srv/keycrypt/backups >> /var/log/keycrypt-backup.log 2>&1
```

A backup contains only ciphertext, password hashes, wrapped keys and account metadata (emails,
IP addresses in the activity log). Nobody can decrypt a vault from it, but treat it as private.

Users should also keep their own **encrypted export** (Settings → Export): it doesn't depend on
your server at all.

The script runs `pg_dump` inside the compose `db` service. Use `COMPOSE="docker compose -f
/path/to/docker-compose.yml"` if you run it from elsewhere, or `DATABASE_URL=postgresql://...`
to dump an external database with a local `pg_dump`.

## 7. Restoring a backup

Test a restore now and then; a backup you've never restored is a guess.

```bash
cd /srv/keycrypt
docker compose stop app                                  # nobody writes while you restore
scripts/restore.sh backups/keycrypt-20261120T031700Z.sql.gz
docker compose start app
```

`restore.sh` refuses to touch a database that already has tables unless you add `FORCE=1`, which
drops and recreates its `public` schema first. It restores in one transaction: if anything fails,
nothing changes. If the backup is older than the image you run, the app applies the missing
migrations when it starts.

To restore onto a new server: install as in section 2 with the **same `.env`**, run
`docker compose up -d --wait db` (database only), then `scripts/restore.sh <file>`, then
`docker compose up -d --wait`.

## 8. Upgrades

1. Read the [changelog](../CHANGELOG.md) for the versions between yours and the new one.
2. Take a backup: `scripts/backup.sh`.
3. Set the new version in `.env` (`KEYCRYPT_IMAGE=ghcr.io/kanishksharma04/keycrypt:<version>`),
   then:

   ```bash
   docker compose pull app
   docker compose up -d --wait
   curl -s https://vault.example.com/.well-known/keycrypt-build.json   # the running version
   ```

The container applies new database migrations when it starts (`prisma migrate deploy`), before
the server listens. Migrations only go forward. To go back to an older version, restore the backup
you took in step 2 and set the old image again.

To run migrations yourself instead (for example on an external database), set
`SKIP_MIGRATIONS=1` and run them before starting the new version:

```bash
docker compose run --rm -e SKIP_MIGRATIONS=0 app true    # migrates, then exits
docker compose up -d --wait
```

To check that an image is what the release workflow built, see
[verifying builds](verifying-builds.md) (the image has its own server-actions key, so compare its
files with its own build, not with the release's manifest).

## 9. Troubleshooting

| Symptom                                                        | Cause and fix                                                                                                                     |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| "Create vault" or "Unlock" does nothing, or crypto errors      | The page isn't on `https://` or `localhost`. Put it behind the proxy and set `APP_URL`.                                           |
| Passkeys fail with a "relying party" or origin error           | `APP_URL` doesn't match the address in the browser exactly (scheme, host and port).                                               |
| Everyone shares one rate limit, or "Too many attempts" for all | The app sees the proxy's IP. Set `TRUSTED_IP_HEADER` and make the proxy set that header (section 3).                              |
| `docker compose up` exits with "Set AUTH_SECRET in .env"       | `.env` is missing or not next to `docker-compose.yml`.                                                                            |
| The app restarts in a loop                                     | `docker compose logs app`: usually a malformed setting (named in the log) or the database password changed after the first start. |
| No verification or reset emails                                | SMTP isn't configured, or `docker compose logs app` shows the delivery error.                                                     |
| Two-factor codes stopped working after a move                  | `TOTP_ENCRYPTION_KEY` differs from the old server's. Restore it from your `.env` backup.                                          |

More: the [README](../README.md), the [threat model](threat-model.md) and
[SECURITY.md](../SECURITY.md) for reporting vulnerabilities.
