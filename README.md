# KeyCrypt

> Zero-knowledge encrypted password manager — your secrets never leave your browser unencrypted.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https://github.com/kanishksharma04/KeyCrypt)
![Next.js](https://img.shields.io/badge/Next.js-16-black?logo=next.js)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-blue?logo=typescript)
![License](https://img.shields.io/badge/license-MIT-green)

KeyCrypt encrypts the contents of every vault item in your browser before it reaches the server, which stores them as ciphertext it cannot read without your master password. Item names are encrypted too, and searched in the browser. A little metadata stays in plain text so the server can store and order your items; the table below lists exactly what.

## Who it's for

People who want a **small, auditable, self-hostable** password manager: one app and one
PostgreSQL database, with the cryptography in a single folder, the design written down
([threat model](docs/threat-model.md), [review pack](docs/security-review.md)), and builds you
can check against published hashes. **What it isn't yet:** independently audited,
multi-maintainer, or a native mobile app. It also has no organisations, emergency access or
passkey storage for websites. [docs/positioning.md](docs/positioning.md) has a sourced comparison
with Bitwarden, Vaultwarden, Proton Pass and KeePassXC.

---

## Security model

The full [threat model](docs/threat-model.md) covers assets, attackers, trust boundaries, crypto v2 and what is (and isn't) defended. Why there are two passwords (account and master), and the alternatives considered, is in [ADR 0001](docs/adr/0001-account-and-master-password.md); whether to move to one password is weighed, for a decision after launch feedback, in [ADR 0006](docs/adr/0006-one-password-or-two.md). Reviewers can start from the [security review pack](docs/security-review.md), which includes deterministic [test vectors](docs/test-vectors.json) for every construction. The request for proposals for an independent audit, and who it can go to, is in [docs/audit](docs/audit/README.md). If a password, your recovery key or a signed-in device is exposed, follow the [account-compromise runbook](docs/runbooks/account-compromise.md). To report a vulnerability, see [SECURITY.md](SECURITY.md) (GitHub private vulnerability reporting; also in [`/.well-known/security.txt`](public/.well-known/security.txt)).

| What the server stores                                                                                                                                                                                                                            | What the server never sees                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Ciphertext of each item's name and contents (AES-256-GCM)                                                                                                                                                                                         | Master password                                                   |
| Random IV per item                                                                                                                                                                                                                                | Vault key                                                         |
| Salt, wrapped vault key (master password + recovery key + optional passkeys), verifier; when the recovery key was created and confirmed saved; the encrypted vault manifest and its counter                                                       | Item names and contents (usernames, passwords, URLs, notes, keys) |
| Argon2id hash of the account password; two-factor secret (encrypted with a server key) and backup-code hashes; passkey public keys                                                                                                                | Recovery key                                                      |
| **Plain-text metadata:** item types (including whether an item is an SSH key, card or identity), favourite flags, created/updated times, when an item was moved to Trash (`deletedAt`), which folder each item is in (folder names are encrypted) |                                                                   |
| **Audit log:** account events with timestamps, IP address and browser, item type on create, export format; kept 180 days by default (`AUDIT_RETENTION_DAYS`, 7–365)                                                                               |                                                                   |
| **Sharing (optional):** your sharing and signing public keys and private keys (encrypted with the vault key); who shared which item with whom and when, as ciphertext under a per-share key, signed by the owner                                  | Shared items' names and contents                                  |
| **Shared vaults (optional):** each vault's name and items as ciphertext under the vault's own key; each member's copy of that key, sealed for them and signed by the owner; who is in which vault, with which role                                | Shared vault names and items                                      |

The server also handles your email and name, your account password while you sign in, sign up,
reset it or confirm it (it stores only the Argon2id hash), the session cookie, and client IPs and
emails for rate limiting. From the ciphertext it can tell how many items you have and roughly how
large each one is. Each audit entry records the IP address and browser (user agent) of the request; you can see them under Settings → Recent activity. Failed server requests are logged as one scrubbed line, without request bodies, headers or cookies (see [Monitoring](#monitoring)).

**Offline copy (installable app).** After each online load of the vault, your browser keeps the
latest **encrypted** vault (salt, KDF parameters, wrapped vault key, verifier and item ciphertext,
never a key or plaintext) in IndexedDB, so the installed app can unlock it read-only at `/offline`
without a connection. It's removed when you sign out, delete your account or sign out of all
devices, and on the next online visit to the sign-in page. Like an encrypted export, it can be
attacked offline only by guessing your master password (Argon2id).

**Breached-password check (opt-in).** The "Check for breached passwords" button in vault health
asks [Have I Been Pwned](https://haveibeenpwned.com/Passwords) directly from your browser. Each
password is hashed with SHA-1 in the browser and only the first 5 hex characters of the hash are
sent (k-anonymity, with response padding); the returned suffixes are compared locally. Neither
your passwords nor their full hashes leave the browser, and KeyCrypt's server is not involved.
Have I Been Pwned sees those prefixes and your IP address.

```
vaultKey   = random 256-bit AES-GCM key (generated in the browser)
kek        = Argon2id(masterPassword, salt, 64 MiB, 3 iterations, parallelism 1)
wrapped    = AES-256-GCM(kek, randomIV, vaultKey)      # what the server stores
ciphertext = AES-256-GCM(vaultKey, randomIV, plaintext)
```

The vault key exists only in this page's memory. It is never written to disk or browser storage, and it is gone when you lock, after 15 minutes of inactivity or 5 minutes in a hidden tab, or when the page is closed or reloaded.

---

## Features

### Vault item types

- **Login credentials** — username, password, URL with one-click copy and site launch, and a password history: changing a login's password keeps the old one (newest first, up to 10) inside the item's ciphertext, shown in the details panel with reveal and copy. It's included in the encrypted export, never in the plain CSV
- **Secure notes** — encrypted free-form text for PINs, recovery codes, sensitive memos
- **API keys** — key, description, notes with monospace display
- **Wi-Fi passwords** — SSID, password, security type (WPA2 / WPA3 / WEP / Open)
- **Authenticators (TOTP)** — a setup key or `otpauth://` link; the vault shows the live code with a countdown (SHA-1/256/512, 6–8 digits). Logins can hold a TOTP key too, and imports from Bitwarden, 1Password and LastPass carry it over. Codes are computed in the browser
- **SSH keys** — private key, public key, passphrase and notes. The SHA-256 fingerprint (as `ssh-keygen -lf` prints it) is computed in the browser, and the public key is read from an OpenSSH private key if you leave it empty (`src/lib/crypto/ssh.ts`)
- **Payment cards** — cardholder, number, expiry (MM/YY), CVV and notes. The brand comes from the number, and the list shows only the brand, the last four digits and the expiry. The number and CVV stay masked in the details panel until revealed. Search matches the last four digits, never the full number or the CVV
- **Identities** — full name, email, phone and address, for filling forms by hand
- SSH keys, cards and identities are excluded from vault health, are exported (encrypted JSON, or CSV notes with custom fields that re-import as the same type) and are imported from Bitwarden JSON (cards, identities and SSH keys; an imported fingerprint is always recomputed)

### Security & crypto

- Zero-knowledge architecture — master password never transmitted
- AES-256-GCM encryption with a unique random IV per item
- Argon2id key derivation (64 MiB, 3 iterations) in a Web Worker, wrapping a random 256-bit vault key
- Nonce-based Content Security Policy (CSP) + HSTS in production
- Auto-lock after 15 minutes of inactivity or 5 minutes in a hidden tab (also checked on wake from sleep)
- Master password change re-wraps the vault key in the browser; items are not re-encrypted
- Vault-key rotation (Settings): a new random vault key, every item, folder name and the sharing key re-encrypted under it in the browser, a new recovery key, passkey-unlock wraps removed
- Vault manifest: an encrypted record of every item's ciphertext hash, folder, favourite and Trash state, sent with every write and checked on every load, so a server that hides, rolls back or changes items is reported ([ADR 0003](docs/adr/0003-vault-integrity.md))

### Vault UX

- **Command palette** — `⌘K` / `Ctrl+K` for quick navigation, item search, and actions (new item, lock vault, toggle theme)
- **Vault health score** — client-side detection of weak (zxcvbn), reused and stale passwords and logins without a saved 2FA code, plus an opt-in breached-password check (k-anonymity, Have I Been Pwned); decrypted data never leaves the browser
- **Item details panel** — opens from the right with every field; reveal toggles, one-click copy with ✓ checkmark feedback, edit and delete
- **Password generator** — configurable length, character sets, live entropy score
- **Passkey-first setup** — the last step of vault setup offers a passkey that signs you in and, where the browser supports WebAuthn PRF, unlocks the vault too, so you rarely type a password; "Skip for now" leaves it for Settings → Passkeys
- **Suggested passphrase** — vault setup can suggest a master password of six random words from the [EFF large wordlist](https://www.eff.org/dice) (about 77 bits, `crypto.getRandomValues`), shown once to write down
- **Recovery kit** — a one-time recovery key (shown at setup, regenerable in Settings) that unlocks the vault and lets you set a new master password if you forget it
- **Export** — Settings → Export, built in the browser: an encrypted JSON file (`keycrypt-export` v2: Argon2id with the vault's parameters, 64 MiB / 3 iterations, + AES-256-GCM under a separate export password; older v1 files, PBKDF2 600k, still import), or a plain Bitwarden-format CSV after re-entering your account password
- **Folders** — group items into folders (create, rename, delete, move, filter; the command palette finds items by folder and jumps to a folder). Folder names are encrypted in the browser with the vault key, bound to the user and folder id
- **Browser extension (MVP)** — `extension/`: a Manifest V3 extension that unlocks the vault locally (same crypto module) and stays unlocked for a while (10 minutes by default; the key lives only in the background worker's memory), fills logins and authenticator codes for the current site, and can offer to save a newly submitted login (opt-in, encrypted in the extension, sent as ciphertext to `POST /api/ext/items`). See [extension/README.md](extension/README.md)
- **Phones** — bottom tabs, 44px touch targets on touch screens, safe areas (notch, home indicator), full-screen item details with copy buttons in reach, and an offer to install the app (Share → Add to Home Screen on iOS). Checked by Playwright on an iPhone and a Pixel viewport (`e2e/mobile.spec.ts`). No native app or mobile autofill ([ADR 0002](docs/adr/0002-product-direction.md))
- **Import** — Settings → Import from Bitwarden (JSON, password-protected JSON or CSV), KeePass / KeePassXC (`.kdbx`, KDBX 4 and 3.1, protected by a password), 1Password, LastPass and Chrome/Edge CSV, or a KeyCrypt encrypted export. Encrypted files are decrypted in the browser with their password ([ADR 0004](docs/adr/0004-encrypted-imports.md)). The file is parsed in the browser and never uploaded; a preview shows counts per type and skipped rows, then each item is encrypted in the browser and saved in batches of 50. Step-by-step migration guides, with what each importer keeps and drops: [Bitwarden](docs/migrate/bitwarden.md), [1Password](docs/migrate/1password.md), [LastPass](docs/migrate/lastpass.md), [KeePass / KeePassXC](docs/migrate/keepass.md) and [Chrome / Edge](docs/migrate/chrome.md)
- **Trash** — deleting an item moves it to Trash (`/vault/trash`) for 30 days: restore it, or delete it forever. Trashed items are left out of the list, search, the command palette, vault health, exports and the extension, but still count toward the 5,000-item cap; the daily cron purges them after 30 days
- **Favorites filter** — star items and filter to pinned items only
- **Search** — live filter across name, username, URL, SSID; press `/` to focus, `Escape` to clear
- **Item count** — shows `3 items` or `2 of 5 items` when filtered
- **Relative timestamps** — `2 hours ago`, `3 days ago` on every item row
- **Smart empty states** — contextual messaging and CTAs for empty vault, no results, no favorites
- **Auto-focus** — name field focused on every create dialog open

### Installable app and offline vault

- **Install it** from the browser (web app manifest, `src/app/manifest.ts`; icons in `public/icons`).
  The service worker (`public/sw.js`, production builds only) caches the app shell and the `/offline`
  page; it never caches API responses or vault data. Its caches are named per build
  (`/sw.js?v=<build id>`), and each new version deletes the previous build's caches.
- **Read-only offline vault:** after each online load of the vault, the encrypted vault is kept on
  the device (IndexedDB). Offline, opening the app lands on `/offline`, which unlocks that copy with
  your master password and shows your items with an "Offline, read-only" banner: reveal and copy
  work, editing, Trash and favourites need a connection. The copy is cleared on sign-out, account
  deletion, "Sign out of all devices" and the next online visit to the sign-in page.

### Authentication

- Email + password sign-up with optional email verification. Account and master passwords must be at least 12 characters and rated Strong by zxcvbn (no uppercase/digit/symbol rules), so a long passphrase works and "Password123!" doesn't
- Optional two-factor sign-in (TOTP authenticator app, 10 one-time backup codes)
- Passkeys (WebAuthn): add them in Settings → Passkeys and choose "Sign in with a passkey" on the sign-in page. Signing in with a passkey doesn't unlock the vault by itself.
- **Unlock with passkey (optional, WebAuthn PRF)**: in Settings → Passkeys, "Use to unlock vault" wraps your vault key under a key derived in the browser from the passkey's PRF output (`src/lib/crypto/prf.ts`); the unlock page then offers "Unlock with passkey". Your master password always keeps working. It needs a browser and passkey with PRF support (recent Chrome/Edge/Safari with platform or synced passkeys; not every security key or browser). A synced passkey can unlock your vault wherever it syncs, so your vault is then also protected by that passkey provider's account. See the threat model. Passkeys are bound to the app's host (`NEXT_PUBLIC_APP_URL`), so they don't work on preview URLs
- **Shared vaults for families (optional)**: Families → create a vault and add people (with sharing on) as editors or viewers, after comparing key fingerprints. The vault has its own key, sealed for each member and signed by the owner; items are encrypted in members' browsers. Removing a member doesn't re-key the vault ([ADR 0005](docs/adr/0005-shared-vaults-and-emergency-access.md))
- **Share an item read-only (optional)**: turn sharing on in Settings → Sharing (an ECDH P-256 key pair and an ECDSA P-256 signing key pair made in your browser; the private keys are encrypted with your vault key). Then open an item, choose "Share" and enter another KeyCrypt user's email. Their browser can decrypt the copy, and nobody else's can, including the server's. They see it read-only under "Shared", marked "Verified sender" when your signature checks out. Compare the key fingerprint shown in the share dialog with the one in their Settings → Sharing, because the server hands out the public keys. A share is a **snapshot**: later edits aren't sent until you share again. Revoking deletes their copy but can't undo what they already saw. See the threat model (`src/lib/crypto/sharing.ts`)
- Change your email address from Settings: a confirmation link goes to the new address (valid 1 hour, single use) and a notice to the old one; confirming signs you out everywhere
- Sign out of all devices; permanent account deletion from Settings
- Password visibility toggle on sign-in, sign-up, and vault unlock forms
- Sign-out from vault header or settings
- User initials avatar derived from session

### UI & theming

- **Palette and type** — warm paper / charcoal palette with a bronze accent; Fraunces for display
  headings, Inter for text, IBM Plex Mono for annotations on the landing page
- **Landing page** — laid out like a technical journal: a masthead, numbered sections, margin
  notes, a printed "Fig. 1" of a `VaultItem` row as the database stores it, and the "What the
  server can see" list (always in the light palette)
- **Vault** — a header with search (`⌘K`), lock and theme switch; a toolbar with search,
  favourites filter and "New item"; compact item rows with a type icon, name, detail and relative
  time, whose actions appear on hover or focus
- **Item details** — a 420 px side panel from the right (full width on phones)
- **Dashboard** — vault health with per-factor breakdown and per-issue review, stat cards, items
  by type and recent activity
- **Gate screens** — restyled sign-in, sign-up, setup and unlock screens
- Dark / light / system theme; skeleton rows while loading; `prefers-reduced-motion` respected
- Responsive down to phone widths

---

## Tech stack

| Layer             | Choice                                                                                                                                   |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Framework         | Next.js 16 (App Router, React 19)                                                                                                        |
| Language          | TypeScript (strict)                                                                                                                      |
| Styling           | Tailwind CSS v4 + shadcn/ui + base-nova                                                                                                  |
| Auth              | Auth.js v5 (Credentials provider, JWT sessions)                                                                                          |
| Database          | PostgreSQL via Prisma 7 (Neon recommended)                                                                                               |
| Crypto            | Web Crypto API (AES-256-GCM, HKDF, SHA) + `hash-wasm` (Argon2id, in a Web Worker); `@node-rs/argon2` for account passwords on the server |
| Password strength | zxcvbn (`@zxcvbn-ts`, lazy-loaded)                                                                                                       |
| Testing           | Vitest (unit, integration against Postgres), Playwright (end-to-end, extension)                                                          |
| Package manager   | pnpm                                                                                                                                     |

---

## Getting started

### 1. Clone and install

```bash
git clone https://github.com/kanishksharma04/KeyCrypt.git
cd KeyCrypt
pnpm install
```

### 2. Configure environment variables

```bash
cp .env.example .env.local
```

Edit `.env.local`:

```env
# PostgreSQL — Neon connection string recommended
DATABASE_URL="postgresql://..."

# Generate a secret: openssl rand -base64 32
AUTH_SECRET="..."

# Public URL of your app
NEXT_PUBLIC_APP_URL="http://localhost:3000"

# Required for Auth.js behind a proxy
AUTH_URL="http://localhost:3000"

# Optional — enables email verification on sign-up
# Without SMTP, accounts are auto-verified immediately
SMTP_HOST=""
SMTP_PORT="587"
SMTP_USER=""
SMTP_PASS=""
EMAIL_FROM="KeyCrypt <noreply@yourdomain.com>"
```

Run `pnpm check:env` to list, by name, any required or recommended setting that is missing
(see [Checking production settings](#checking-production-settings)).

### 3. Apply the database migrations

The schema is managed with Prisma Migrate (`prisma/migrations`). On a new, empty database:

```bash
pnpm db:deploy    # prisma migrate deploy — applies every pending migration
```

**Existing database created with `db:push`?** Its tables already match the baseline
migration, so mark it as applied once instead of running it:

```bash
pnpm prisma migrate resolve --applied 0_init
pnpm db:deploy    # should report "No pending migrations to apply"
```

**Changing the schema:** edit `prisma/schema.prisma`, then run `pnpm db:migrate --name <change>`
against your local dev database. This creates a new folder in `prisma/migrations`; commit it
with the schema change.

`pnpm db:push` still exists for throwaway local databases only. It skips migration history
and can drop data without asking, so never point it at a database you care about.

### 4. Start the dev server

```bash
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000).

---

## Scripts

```bash
pnpm dev          # Start development server (Turbopack)
pnpm build        # Production build
pnpm start        # Start production server
pnpm check:env    # List missing or malformed production settings (names only)
pnpm build:manifest              # After pnpm build: SHA-256 of .next/static and sw.js → build-manifest.sha256.json
pnpm verify:deployment <url>     # Check every file a deployment serves against a build manifest (docs/verifying-builds.md)
pnpm typecheck    # TypeScript type check
pnpm lint         # ESLint
pnpm test         # Vitest unit tests (no database)
pnpm test:coverage # Unit tests with coverage; fails below the thresholds (src/lib, stricter for src/lib/crypto)
pnpm test:integration # Server-action tests against Postgres (see below)
pnpm test:e2e     # Playwright end-to-end tests against a production build (see below)
pnpm test:docker  # Smoke test against a running Docker container (see Self-hosting)
pnpm ext:build    # Build the browser extension into extension/dist/chrome and extension/dist/firefox
pnpm ext:package  # Store zips for Chrome/Edge and Firefox (KEYCRYPT_APP_URL=https://… required)
pnpm test:extension # Load the extension unpacked in Chromium and fill a test form
pnpm db:deploy    # Apply pending migrations (prisma migrate deploy)
pnpm db:migrate   # Create + apply a new migration in development (prisma migrate dev)
pnpm db:push      # Throwaway local databases only — no migration history
pnpm db:studio    # Open Prisma Studio
```

### Checking production settings

```bash
pnpm check:env              # real environment + .env.production.local, .env.local, .env.production, .env
pnpm check:env --no-dotenv  # real environment only
pnpm check:env --warn-only  # report, but always exit 0
```

It lists, by name only, which settings are missing or malformed; it never prints a value.
**Required:** `DATABASE_URL`, `AUTH_SECRET`, `NEXT_PUBLIC_APP_URL`, `AUTH_URL`.
**Recommended:** `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `SMTP_HOST`, `SMTP_PORT`,
`SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM`, `TOTP_ENCRYPTION_KEY`, `CRON_SECRET`, `ADMIN_EMAILS`,
`OPERATOR_NAME`, `OPERATOR_CONTACT`. Values are checked with the same
rules as `src/lib/env.ts` (valid URLs, a 32-character `AUTH_SECRET`, a 32-byte base64
`TOTP_ENCRYPTION_KEY`, both Upstash settings or neither). It exits 1 when a required setting is
missing or any setting is malformed. The same report is printed by Vercel production builds
(`scripts/vercel-build.mjs`) and logged once when a production server starts
(`src/instrumentation.ts`); neither stops the build or the server.

### Integration tests

Server actions are tested against a real, throwaway Postgres:

```bash
docker compose -f docker-compose.test.yml up -d --wait
export DATABASE_URL_TEST=postgresql://keycrypt:keycrypt@localhost:54329/keycrypt_test
pnpm test:integration
```

The suite applies migrations (`prisma migrate deploy`) once, then truncates every table
before each test. It refuses to run unless the database name contains `test`.
`pnpm test:integration --coverage` also measures `src/server` and the server-side helpers only
these tests reach (`src/test/coverage-scope.ts`), and fails below the thresholds in
`vitest.integration.config.ts`. CI runs both coverage runs.

### End-to-end tests

With the same test database and `DATABASE_URL_TEST` exported:

```bash
pnpm exec playwright install chromium   # once
pnpm test:e2e
```

Playwright migrates the database, runs `pnpm build && pnpm start` (production mode, so the
CSP nonce and HSTS are live) and drives Chromium through sign-up, vault setup, the login, note, API-key and WiFi
item types, lock/unlock and a master-password change; separate specs cover authenticators,
folders, import, export, recovery, two-factor sign-in and account deletion. SMTP is left unset so new accounts are
auto-verified, and rate limits are switched off with `E2E=1` + `E2E_DISABLE_RATE_LIMIT=1`.
Never set those two variables in a real deployment.

---

## Verifying builds

Each release attaches `build-manifest.sha256.json`, the SHA-256 of every file served from
`/_next/static` (except `.map` source maps) and of the service worker `/sw.js`, and each deployment reports its build at
`/.well-known/keycrypt-build.json` (the build ID is the git commit SHA). `pnpm verify:deployment
<url> --manifest build-manifest.sha256.json` downloads every file in the manifest (including the
unlock page's code and the Argon2id worker), checks that the public pages load nothing else, and
reports mismatched, missing and extra files.
This catches a server serving different code than the published build. It doesn't catch a
compromised build pipeline. Builds are only identical with the same
`NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`, which production and the release workflow share (the Docker
image has its own). Since 0.4.0 the hosted demo is deployed only by the release workflow, from the
exact output it hashed (`vercel build`, then `vercel deploy --prebuilt`), and the manifest and the
Docker image are signed with keyless cosign (Sigstore); `--verify-signature` checks the manifest's
signature. CI fails if two builds of the same commit differ. See
[docs/verifying-builds.md](docs/verifying-builds.md).

## Self-hosting with Docker

**Step-by-step guide:** [docs/self-hosting.md](docs/self-hosting.md) covers HTTPS with Caddy,
Traefik or nginx, the client-IP header, every setting, scheduled jobs, backups and restores
(`scripts/backup.sh`, `scripts/restore.sh`) and upgrades. The summary:

Each release publishes a multi-arch image (`linux/amd64`, `linux/arm64`) to GitHub Container
Registry: **`ghcr.io/kanishksharma04/keycrypt`**, tagged with the version (`0.3.0`, `0.3`) and
`latest`, with build provenance and an SBOM attached
(`.github/workflows/docker-publish.yml`). It's built from the repository's `Dockerfile`: a
Next.js standalone server on Node 22, Debian slim, running as a non-root user. `docker-compose.yml`
runs it with PostgreSQL 16. At start-up the container runs `prisma migrate deploy`, then starts
the server.

1. Create a `.env` file next to `docker-compose.yml`:

   ```bash
   AUTH_SECRET=...            # openssl rand -base64 32
   POSTGRES_PASSWORD=...      # a long random password
   TOTP_ENCRYPTION_KEY=...    # optional, enables two-factor sign-in: openssl rand -base64 32
   OPERATOR_CONTACT=you@example.com   # optional, shown on /privacy and /terms
   APP_URL=https://vault.example.com   # optional, default http://localhost:3000
   APP_PORT=3000              # optional, host port
   ```

2. Start it (this pulls the image):

   ```bash
   docker compose up -d --wait
   ```

   To pin a version, set `KEYCRYPT_IMAGE=ghcr.io/kanishksharma04/keycrypt:0.3.0` in `.env`. To
   build the image from your checkout instead, add `--build`. To check what you're running:
   `docker buildx imagetools inspect ghcr.io/kanishksharma04/keycrypt:0.3.0 --format '{{ json .Provenance }}'`
   shows the provenance (source repository, commit and workflow), and
   `curl http://localhost:3000/.well-known/keycrypt-build.json` shows the build ID (the commit).

3. Open `APP_URL` and create an account.

| Variable                                                         | Required      | Notes                                                                                                                                                                                 |
| ---------------------------------------------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AUTH_SECRET`                                                    | yes           | Signs sessions and re-auth cookies. `openssl rand -base64 32`                                                                                                                         |
| `POSTGRES_PASSWORD`                                              | yes           | Password of the bundled Postgres; `DATABASE_URL` is built from it                                                                                                                     |
| `APP_URL`                                                        | no            | Public URL, used for `AUTH_URL` and `NEXT_PUBLIC_APP_URL` (passkeys, email links). Read at start-up, so the published image works at any address; restart after changing it           |
| `KEYCRYPT_IMAGE`                                                 | no            | Image to run. Default `ghcr.io/kanishksharma04/keycrypt:latest`; pin a version for predictable upgrades                                                                               |
| `TOTP_ENCRYPTION_KEY`                                            | no            | 32 random bytes, base64. Without it two-factor sign-in is unavailable. Changing it breaks existing 2FA codes (backup codes still work)                                                |
| `OPERATOR_NAME`                                                  | no            | The person or organisation running the instance, shown before `OPERATOR_CONTACT` on `/privacy` and `/terms` (ignored without a contact)                                               |
| `DEMO_MODE`                                                      | no            | `1` on a public demo: every page shows a banner saying not to store real passwords and that data may be deleted                                                                       |
| `SIGNUPS`                                                        | no            | Who may create an account: `open` (default), `invite` (needs `SIGNUP_INVITE_CODE`) or `closed` (existing accounts keep working). Read per request; any other value counts as `closed` |
| `SIGNUP_INVITE_CODE`                                             | with `invite` | The code new users must enter when `SIGNUPS=invite`; at least 12 characters, compared in constant time                                                                                |
| `ADMIN_EMAILS`                                                   | no            | Comma-separated account emails that may open `/admin` (accounts, disabling accounts, configuration health), after confirming their password. Empty = nobody                           |
| `OPERATOR_CONTACT`                                               | no            | Who runs this instance (email or `https://` URL), shown on `/privacy` and `/terms`. Without it they show a neutral placeholder                                                        |
| `CRON_SECRET`                                                    | no            | Only if you call `/api/cron/prune-audit` from your own scheduler (`Authorization: Bearer <CRON_SECRET>`). Without it the app prunes the activity log itself, at most once a day       |
| `AUDIT_RETENTION_DAYS`                                           | no            | Days the activity log (IP addresses, browsers) is kept: a whole number from 7 to 365. Default 180; shown on `/privacy`                                                                |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`             | no            | Shared rate-limit store. Not needed for a single container                                                                                                                            |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM` | no            | Email verification and password reset. Without SMTP, new accounts are verified automatically and "Forgot password?" is hidden                                                         |

Things to know:

- **HTTPS is required** beyond `localhost`: browsers only expose the Web Crypto API (which does all
  vault encryption) on `https://` or `localhost`. Put the container behind a TLS-terminating
  reverse proxy (Caddy, Traefik, nginx) and set `APP_URL` to the `https://` address.
- **Rate limiting**: sign-in allows 5 attempts per IP per 15 minutes, 10 per email from one IP per
  15 minutes and 100 per email per hour across all IPs (attempts a stricter limit refused don't
  count toward the next, so one IP can't lock anyone out). It falls back to an in-memory store when
  Upstash isn't configured. That's fine
  for **one** app container (limits reset when it restarts, and a warning is logged once);
  run more than one instance only with Upstash. Limits are shared across instances only with
  Upstash Redis.
- **Activity-log retention**: entries are kept 180 days unless `AUDIT_RETENTION_DAYS` says
  otherwise (7 to 365; `/privacy` shows the value). Without a scheduler, the server deletes older
  entries itself, at most once a day, when an event is logged. To prune on a fixed schedule instead, set
  `CRON_SECRET` and call `curl -H "Authorization: Bearer $CRON_SECRET" https://<host>/api/cron/prune-audit`
  from cron.
- **Backups**: the database lives in the `pgdata` volume. `scripts/backup.sh` writes a gzipped,
  timestamped `pg_dump` and keeps the newest 14; `scripts/restore.sh` restores one in a single
  transaction (see the guide). Keep `.env` too, and encrypted exports (Settings → Export). The
  operator can't decrypt vaults, so neither can a backup.
- **Behind a reverse proxy**, set `TRUSTED_IP_HEADER` to the header the proxy overwrites with the
  client IP (e.g. `x-real-ip`) and `APP_PORT=127.0.0.1:3000`, or clients can choose the IP that
  rate limits see.
- **Updating**: `docker compose pull && docker compose up -d --wait` (or, if you build from
  source, `git pull && docker compose up -d --build --wait`). New migrations are applied when the
  container starts (`SKIP_MIGRATIONS=1` turns that off). Take a backup first.
- **Server-actions key**: each image build stores its own Next.js server-actions key in the
  image, so it's readable by anyone who pulls it. KeyCrypt has no inline server actions that close
  over values, so the key protects nothing here.
- **Smoke test** a running instance: `DOCKER_APP_URL=http://localhost:3000 pnpm test:docker`
  (creates a throwaway account).

---

## Monitoring

Server errors are reported without sending vault data anywhere and without any third-party
service. For every failed server request (page render, route handler or server action),
`onRequestError` in `src/instrumentation.ts` writes **one JSON line to stdout**, which shows up in
Vercel's runtime logs and in `docker logs`:

```json
{
  "level": "error",
  "event": "request_error",
  "route": "/vault/settings",
  "routeType": "action",
  "method": "POST",
  "name": "TypeError",
  "message": "Cannot read properties of undefined (reading 'id')",
  "digest": "3562928504",
  "timestamp": "2026-11-09T21:39:57.000Z"
}
```

- **Logged:** the route pattern (never the concrete path, whose query string can hold reset or
  verification tokens), method, error name, Next.js digest, time, and the error message cut to
  300 characters after emails, URLs with credentials, query strings, JWTs and long token- or
  ciphertext-like strings are redacted (`scrubErrorMessage` in `src/lib/error-report.ts`).
- **Never logged:** request bodies, headers, cookies, form data or server-action arguments; the
  reporter is never given them.
- In production, Next.js's own unscrubbed print of the same error (message and stack trace) is
  suppressed, so each error appears once. Use the digest to match a log line to what a user saw;
  run `pnpm dev` locally for full stack traces.
- The error pages (`src/app/error.tsx`, `src/app/global-error.tsx`) show a plain message and the
  digest, never the error message. **Errors in the browser are not reported anywhere**, because
  they could contain decrypted vault data.

**Health check:** `GET /api/health` answers `200 {"ok": true}` when the server can reach its
database and `503 {"ok": false}` when it can't, with `Cache-Control: no-store` and nothing else
(no version, host name or error text). It needs no session and allows 60 requests per minute per
IP. Point an uptime monitor at it; the release workflow's smoke test uses it too.

---

## Deploying to Vercel

1. Push to GitHub and import the repo in the [Vercel dashboard](https://vercel.com/new).
2. Set these environment variables:

| Variable                   | Value                                                                  |
| -------------------------- | ---------------------------------------------------------------------- |
| `DATABASE_URL`             | Neon pooler connection string                                          |
| `AUTH_SECRET`              | `openssl rand -base64 32`                                              |
| `AUTH_URL`                 | `https://your-app.vercel.app`                                          |
| `AUTH_TRUST_HOST`          | `true`                                                                 |
| `NEXT_PUBLIC_APP_URL`      | `https://your-app.vercel.app`                                          |
| `UPSTASH_REDIS_REST_URL`   | Upstash Redis REST URL (needed on Vercel for shared rate limits)       |
| `UPSTASH_REDIS_REST_TOKEN` | Upstash Redis REST token (needed on Vercel for shared rate limits)     |
| `TOTP_ENCRYPTION_KEY`      | `openssl rand -base64 32` (enables 2FA)                                |
| `CRON_SECRET`              | `openssl rand -base64 32` (authorises the daily audit-log cron)        |
| `OPERATOR_CONTACT`         | Your contact email or URL, shown on `/privacy` and `/terms` (optional) |

3. Deploy. **This repository's `vercel.json` turns off Git deployments of `main`**, because
   KeyCrypt's own production is deployed by the release workflow from the build it hashed
   ([docs/verifying-builds.md](docs/verifying-builds.md#how-production-gets-its-build)). For your
   own deployment, either remove `"main": false` from `vercel.json` to let Vercel build `main`, or
   use the release workflow with your own secrets ([docs/release-process.md](docs/release-process.md)).
   Vercel-hosted builds run `pnpm vercel-build` (`scripts/vercel-build.mjs`), which
   applies pending migrations with `prisma migrate deploy` before `next build`, over the
   direct connection (`DIRECT_URL` if set, otherwise the Neon pooler URL without
   `-pooler`). `pnpm build` itself never migrates. If the database was created with
   `db:push`, the build baselines `0_init` automatically (only when that is the sole
   failure); by hand it is
   `DATABASE_URL=<direct connection string> pnpm prisma migrate resolve --applied 0_init`.
   The build log also lists missing production settings by name (`pnpm check:env`).

4. **Activity-log retention.** `vercel.json` schedules `GET /api/cron/prune-audit` daily at
   03:17 UTC; it deletes activity-log entries older than `AUDIT_RETENTION_DAYS` (default 180) days for every user. Set
   `CRON_SECRET` (Production) so Vercel Cron can call it; without it the route answers 401 and the
   app falls back to pruning on its own at most once a day per instance.

### Migrating preview deployments

Preview builds skip migrations unless you opt in. Opted in, each preview build applies the
branch's pending migrations to a **separate preview database** before `next build`, so a new
migration runs somewhere real before it reaches production. Set these in Vercel for the
**Preview** environment only:

| Variable                   | Value                                                                                             |
| -------------------------- | ------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`             | A database just for previews, e.g. a Neon branch (`DIRECT_URL` optional, as in production)        |
| `PREVIEW_MIGRATIONS`       | `1`                                                                                               |
| `PRODUCTION_DATABASE_HOST` | The **production** database's host name, e.g. `ep-xyz-123.eu-central-1.aws.neon.tech` (no secret) |

The build compares that host with the preview's `DATABASE_URL` and migration connection
(ignoring Neon's `-pooler` suffix) and **fails without migrating** if they match, if
`PRODUCTION_DATABASE_HOST` is missing, or if the preview `DATABASE_URL` is missing. Without
`PREVIEW_MIGRATIONS=1`, previews build without migrating, as before; don't opt in while
Preview still shares the production database. Connection strings are never printed. The
logic is `planMigrations()` in `scripts/lib/migration-plan.mjs`.

---

## Roadmap

KeyCrypt is the verifiable, readable password manager for self-hosters and families
([ADR 0002](docs/adr/0002-product-direction.md)). Not built yet, roughly in order (details in
[docs/positioning.md](docs/positioning.md#roadmap)):

1. **An independent security review**, starting from the [review pack](docs/security-review.md).
2. **Emergency access**: a trusted contact can request access after a waiting period you set
   (designed in [ADR 0005](docs/adr/0005-shared-vaults-and-emergency-access.md)).
3. **File attachments**: encrypted files attached to items. It needs blob storage, streaming
   encryption in the browser and per-user quotas.
4. **More maintainers.**

Not planned: native mobile apps and mobile autofill.

## Changelog

Release notes live in [CHANGELOG.md](CHANGELOG.md). Pushing a `v*.*.*` tag that matches
`package.json` runs the checks and publishes a GitHub Release with that version's section
(`.github/workflows/release.yml`).

---

## Project structure

```
.
├── src/
│   ├── app/                    # Next.js App Router pages & layouts
│   │   ├── api/
│   │   │   ├── auth/           # Auth.js route handler
│   │   │   └── ext/            # JSON API for the browser extension (session cookie, ciphertext only)
│   │   ├── auth/               # Sign-in, sign-up, forgot/reset password, verify email
│   │   ├── vault/
│   │   │   ├── (app)/          # Unlocked vault — list, dashboard, settings
│   │   │   └── (gate)/         # Vault setup & unlock screens
│   │   ├── layout.tsx          # Root layout with fonts, CSP nonce + OG metadata
│   │   └── page.tsx            # Landing page (composes src/features/landing)
│   ├── components/
│   │   ├── shared/             # ThemeToggle, KeyCryptLogo, design icons, sign-out button
│   │   └── ui/                 # shadcn/ui primitives — Button, Input, Dialog, Command, …
│   ├── features/
│   │   ├── auth/               # Sign-in/up forms, forgot/reset password
│   │   ├── landing/            # One component per landing-page section
│   │   └── vault/              # Vault list, header, toolbar, item rows and details panel, dialogs,
│   │                           # health score, import/export, recovery kit, two-factor settings
│   ├── lib/
│   │   ├── crypto/             # All cryptography (public API in index.ts) — KDF, wrapping, AAD, recovery
│   │   ├── auth.ts             # Auth.js configuration (Credentials provider, JWT sessions)
│   │   ├── env.ts              # Start-up validation of environment variables
│   │   ├── env-check.mjs       # Missing/malformed production settings (pnpm check:env)
│   │   ├── vault-health.ts     # Client-side weak/reused/stale/breached password scoring
│   │   ├── rate-limit.ts       # Rate limiting (Upstash Redis, in-memory fallback)
│   │   └── db.ts               # Prisma client singleton
│   ├── providers/              # ThemeProvider, VaultLockProvider, CommandPaletteProvider
│   ├── schemas/                # Zod schemas for server actions, vault items and auth forms
│   ├── server/                 # Server actions — vault, items, folders, auth, two-factor, export, account, settings
│   ├── types/                  # Shared TypeScript types
│   ├── instrumentation.ts      # Logs missing production settings at start-up
│   └── proxy.ts                # Next 16 proxy: session check, route guards, CSP nonce
├── extension/                  # Manifest V3 browser extension (imports keycrypt/crypto)
├── prisma/
│   ├── schema.prisma
│   └── migrations/             # Prisma Migrate history (0_init = baseline)
├── e2e/                        # Playwright specs (app, Docker smoke test, extension)
├── docs/                       # threat-model.md, security-review.md, positioning.md, adr/, blog/, launch/
├── scripts/                    # vercel-build.mjs, check-env.mjs
├── CHANGELOG.md
├── LICENSE                     # MIT
└── SECURITY.md
```

---

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, tests and the security rules every change
follows, [GOVERNANCE.md](GOVERNANCE.md) for how decisions are made (pull requests, reviews and
ADRs), [MAINTAINERS.md](MAINTAINERS.md) for who maintains KeyCrypt, how to join and what release
access involves,
[docs/triage.md](docs/triage.md) for labels and response targets, and
[docs/release-process.md](docs/release-process.md) for cutting a release.

---

## License

[MIT](LICENSE) © [Kanishk Sharma](https://github.com/kanishksharma04)

The passphrase wordlist (`src/lib/crypto/eff-large-wordlist.ts`) is the
[EFF large wordlist](https://www.eff.org/dice) by the Electronic Frontier Foundation, licensed under
[CC BY 3.0 US](https://creativecommons.org/licenses/by/3.0/us/).
