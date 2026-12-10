# Changelog

All notable changes to KeyCrypt are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions
follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html) from 0.2.0 on. Each version is
published as a GitHub Release from its `v*.*.*` tag. Entries before 0.2.0 are grouped by the date
they were written up.

## [Unreleased]

## [0.5.1] - 2026-12-10

### Added

- A blog at `/blog`, linked from the landing page's footer. Posts are the Markdown files in
  `docs/blog`, compiled into the build and rendered by a small built-in renderer (React elements,
  no Markdown dependency, CSP unchanged). Published: "How KeyCrypt encrypts your vault" (brought
  up to date with key rotation, signed shares and the vault manifest) and "How to check that a
  KeyCrypt deployment runs the published build".
- `AUDIT_RETENTION_DAYS` sets how long the activity log (with IP addresses and browsers) is kept:
  a whole number of days from 7 to 365, default 180, checked at start-up and by `pnpm check:env`.
  The privacy page, Settings → Recent activity and the landing page show the configured value.
- Migration guides for Bitwarden, 1Password, LastPass, KeePass / KeePassXC and Chrome / Edge in
  `docs/migrate`: how to export, what each importer brings across and what it leaves out, and
  deleting the plain export afterwards. Settings → Import links each one ("How to export from …")
  and now mentions KeePass databases in its summary.

### Changed

- The privacy page names who runs the instance in its own section (`OPERATOR_NAME`,
  `OPERATOR_CONTACT`) and lists how long everything is kept: account and vault data, Trash, shares
  and shared vaults, the activity log, email links, sessions, short-lived confirmations and
  challenges, rate-limit counters, hosting logs and backups, and what stays on your device.
- The contributing guide covers the crypto feature freeze, the test database and extension tests,
  and how to report security issues; the issue chooser sends security reports to `SECURITY.md`,
  and the pull request template asks about the freeze and the extension suite. `SECURITY.md` names
  0.5.x as the supported release.
- TypeScript 6.0 (from 5.9), for the app and the extension.

## [0.5.0] - 2026-12-08

### Added

- A production health check (`.github/workflows/production-health.yml`): every 15 minutes it
  calls `/api/health` with retries, opens one issue labelled `incident` when production stays
  down and closes it when production answers again.
- The privacy policy has a "Browser extension" section (what the extension keeps and sends), and
  `extension/STORE_LISTING.md` lists each permission, the data handled and the default server for
  the store submissions. The extension's version now follows the app's.
- The browser extension checks the vault manifest (ADR 0003) every time the popup loads the
  vault, as the web app does: a login or authenticator key hidden, added, replaced, given another
  type or brought back from Trash, a manifest that doesn't open, or an older counter than it has
  already seen shows "Your vault may have been changed on the server" in the popup, with a link
  to the vault. It uses the existing crypto (`keycrypt/crypto`); nothing new is stored.

### Changed

- Crypto feature freeze until the independent audit report: no new cryptographic features or
  primitives in `src/lib/crypto`, only bug and security fixes, and the size budget stays at 2,100
  lines (addendum to [ADR 0002](docs/adr/0002-product-direction.md)).
- Prisma 7 (from 6.19). The client is generated into `src/generated/prisma` (not committed) and
  connects through the node-postgres driver adapter (`@prisma/adapter-pg`), with no native query
  engine, so `binaryTargets` is gone. The CLI reads the database URL from the new
  `prisma.config.ts` (it still fills in a missing `DATABASE_URL` from `.env`); the Docker image
  runs `migrate deploy` with that config. Connections still give up after 5 seconds, as before.

### Security

- Dependency alerts cleared: papaparse 5.7.2 (CSV import), and pnpm overrides for the patched
  versions of what Prisma's CLI pins (effect 3.22.6, mysql2 3.27.0; the Docker image's CLI gets
  the same), Babel's semver 6.3.2, and development-only brace-expansion, undici, es-toolkit and
  minimatch (through typescript-eslint 8.77). Vitest 4.1.12. `pnpm audit` reports nothing.
- GitHub Actions: checkout 7.0.1, setup-node 7.1.0, upload-artifact 7.0.2,
  dependency-review-action 5.0.1 and pnpm/action-setup 6.1.1, all on Node.js 24 and pinned to
  full commit SHAs.
- Zod 4.6.7 (from 3.25.76), fixing GHSA-mrhx-c7xc-m3w5 (memory exhaustion when validating
  oversized constrained collections). It is now the only Zod in the dependency tree: shadcn is
  updated to 4.24.1, and a pnpm override moves eslint-plugin-react-hooks onto it. Server actions
  still answer `{ error: "Invalid input" }`, and the password schemas are still parsed with
  `safeParseAsync`. Forms can now show "Passwords do not match" together with a password-field
  error, since Zod 4 runs object refinements after field checks fail.

## [0.4.5] - 2026-12-06

0.4.4's deploy also stopped before reaching production; 0.4.5 has the same app code plus this
fix.

### Fixed

- Release workflow: the prebuilt functions reference the tracked `.env.example`, which
  `.vercelignore`'s `.env*` rule left out of the upload. It is now re-included (only at the
  project root); every other env file is still ignored.

## [0.4.4] - 2026-12-06

0.4.3's deploy stopped before reaching production, so production never ran 0.4.3; 0.4.4 has the
same app code plus this fix.

### Fixed

- Release workflow: `vercel deploy --prebuilt` follows `.vercelignore`, which listed `.next`, so
  the upload left out files the prebuilt functions need and the deploy failed. `.next` and
  `node_modules` are no longer ignored, build artefacts are matched at the project root only, and
  a test checks the rules against paths a prebuilt deploy reads.

## [0.4.3] - 2026-12-06

### Added

- **Health endpoint**: `GET /api/health` runs `SELECT 1` and answers `200 {"ok": true}` or
  `503 {"ok": false}`, with `Cache-Control: no-store` and no versions, hostnames or error text.
  It needs no session and has a per-IP rate limit.
- **Post-deploy smoke test and rollback**: after the release workflow verifies the hashed build,
  `scripts/smoke-test.mjs` checks `/api/health` and that a credentials sign-in with a made-up
  address is refused with `CredentialsSignin`. If either fails, production is rolled back to the
  deployment it replaced and the job fails.
- **"Send a test email"** on `/admin`: a fixed message to the operator's own address, to check
  the SMTP settings. The result is success or a generic error (no SMTP details); 5 an hour;
  recorded as `admin.email.test`.
- **Config warnings**: `/admin` config health and `pnpm check:env` flag a production server
  without `ADMIN_EMAILS`, `OPERATOR_NAME`, `OPERATOR_CONTACT` or `CRON_SECRET`, SMTP without
  `EMAIL_FROM`, and serverless instances whose rate limits aren't shared (no Upstash); the last is
  also logged once at start-up.
- **Account-compromise runbook** (`docs/runbooks/account-compromise.md`), linked from
  `SECURITY.md` and the README.
- **Secrets inventory** in `docs/release-process.md`: every secret, where it lives and how to
  rotate it.
- **Secret expiry reminder**: a weekly workflow opens an issue when a secret listed in
  `.github/secret-expiry.json` expires within 21 days.

### Fixed

- Servers without email delivery: "Forgot password?" is hidden on the sign-in page and
  `/auth/forgot-password` explains that resets need email. The forgot-password action returns a
  generic error instead of throwing, and a failed send is logged by error code only, never the
  address. Sign-up is unchanged (accounts are verified at once).
- SSH and TOTP parsing: two regexes that took quadratic time on crafted input (CodeQL
  `js/polynomial-redos`) are replaced with linear code: OpenSSH private-key markers are found
  with `indexOf`, and `=` padding on TOTP secrets is trimmed with a loop.

### Changed

- Dependency updates: `@zxcvbn-ts/core` 4.3.0, `@zxcvbn-ts/language-common` 4.2.0,
  `@testing-library/user-event` 14.6.13, `vite` 8.4.0 (extension), `browserslist` 4.29.6 and
  `baseline-browser-mapping` 2.11.42.

## [0.4.2] - 2026-12-04

### Fixed

- Production: 0.4.1 deployed, but every database query failed, so nobody could sign in. Releases
  build on Ubuntu and Vercel runs Amazon Linux; the Prisma schema now bundles that engine too
  (`binaryTargets = ["native", "rhel-openssl-3.0.x"]`).
- Sign-in: a server error no longer shows "Invalid email or password". Only a real credentials
  failure does; anything else says sign-in isn't working right now.
- Build manifest: source maps (`.map`) are left out. Vercel serves them only to its team, so the
  release workflow's post-deploy check could never fetch them.

## [0.4.1] - 2026-12-04

The first release to reach production through the build-once release workflow. 0.4.0's
workflow stopped before deploying, so production never ran 0.4.0; 0.4.1 has the same app code.

### Fixed

- Release workflow: the "Apply production migrations" step ran `node scripts/vercel-build.mjs`
  directly, so `prisma` wasn't on `PATH` and the job stopped before deploying. It now runs through
  `pnpm exec`.

## [0.4.0] - 2026-12-04

### Added

- **Shared vaults for families** (`/vault/families`): a vault with its own key, sealed for each
  member and signed by the owner; owner, editor and viewer roles enforced by the server
  ([ADR 0005](docs/adr/0005-shared-vaults-and-emergency-access.md), which also designs emergency
  access)
- **Vault-key rotation** (Settings → Vault key): everything re-encrypted under a new key, a new
  recovery key, passkey-unlock wraps removed, other tabs locked
- **Signed shares**: a signing key next to each sharing key; recipients see "Verified sender" or a
  warning, and fingerprints cover both keys
- **Vault integrity check**: an encrypted record of every item, sent with every write and checked
  on every load, so hidden, rolled-back or changed items are reported
  ([ADR 0003](docs/adr/0003-vault-integrity.md))
- **Operator page** (`/admin`, for `ADMIN_EMAILS`): accounts, disabling and re-enabling them, and
  configuration health
- **Imports**: password-protected Bitwarden exports and KeePass / KeePassXC databases (`.kdbx`)
  ([ADR 0004](docs/adr/0004-encrypted-imports.md))
- **Phones**: bottom tabs, 44px touch targets, safe areas, full-screen item details and an
  install prompt; Playwright runs the main flows on iPhone and Pixel viewports
- **Email change** with confirmation, **dashboard reminders** for the recovery key and exports,
  a **passkey and passphrase offer** during setup, and an extension that **connects to any
  KeyCrypt server**
- **Releases are signed** (Sigstore, keyless): the build manifest and the Docker image;
  `verify:deployment --verify-signature` checks the manifest
- Maintainer, release and triage guides, a security-audit request for proposals
  (`docs/audit/`), and a crypto size budget checked in CI

### Changed

- **Production is deployed only by a release**, from exactly the build the release hashed and
  signed (`vercel build`, then `vercel deploy --prebuilt`); production migrations run in that
  workflow, right before the deploy ([docs/verifying-builds.md](docs/verifying-builds.md))
- CI builds every commit twice and fails if the two builds differ
- Accessibility: every key page passes axe (WCAG 2.1 A and AA) in both themes
- Dependency updates (qs, vitest, vite, hono, cross-spawn, fast-uri and others)

### Fixed

- One person could lock another out of password sign-in by failing it from many addresses
- The service worker now versions its caches per build and drops old ones
- On phones, toasts could widen the page and cause sideways scrolling

### Database

- Migrations `20261122110000_recovery_confirmed`, `20261124083000_signed_shares`,
  `20261124100000_vault_manifest`, `20261126080000_user_disabled`,
  `20261126090000_shared_vaults` (all add columns or tables)

## [0.3.0] - 2026-11-20

### Added

- **Passkeys** (WebAuthn, `@simplewebauthn` pinned): sign in with a passkey (user verification
  required, counts as two-factor); add, rename and remove them in Settings → Passkeys after
  confirming the account password. Single-use 5-minute challenges, signature-counter checks
- **Unlock with passkey** (optional, WebAuthn PRF): a passkey's PRF output, through HKDF-SHA-256,
  wraps another copy of the vault key, so the unlock page can skip the master password. The
  master password always keeps working
- **Read-only sharing** between KeyCrypt users: turn sharing on (an ECDH P-256 key pair made in
  the browser, private key encrypted with the vault key), share an item with another user's
  email, compare key fingerprints out of band, revoke. Recipients see a read-only "Shared with
  me" page. A share is a snapshot: sharing again updates it
- **New item types**: SSH keys (fingerprint computed in the browser, public key read from an
  OpenSSH private key), payment cards (brand from the number, masked in the list) and
  identities. All three are included in exports and the CSV round trip, and imported from
  Bitwarden JSON
- **Trash**: deleted items stay in Trash for 30 days, can be restored, and are then purged by
  the daily job
- **Password history** on logins: earlier passwords (up to 10) are kept inside the item's
  ciphertext and shown in its details. They're included in the encrypted export, never in CSV
- **Installable app (PWA)** with a read-only **offline vault**: the latest encrypted vault is
  kept in IndexedDB and unlocked with the master password at `/offline`. It's cleared on sign-out
- **Browser extension**: stays unlocked for a set time (in memory only), offers to save new
  logins (opt-in), fills TOTP codes, supports Firefox, and is packaged for the stores
- **Privacy policy and terms** pages (`/privacy`, `/terms`), with an optional `OPERATOR_CONTACT`
- **Security review pack** (`docs/security-review.md`) and deterministic **test vectors**
  (`docs/test-vectors.json`) for key derivation, key wrapping, item and folder encryption, the
  recovery key, passkey unlock, the encrypted export and sharing. They're generated by an
  independent reference implementation and checked against the app in unit tests
- **Build verification**: the build ID is the git commit SHA, `/.well-known/keycrypt-build.json`
  reports it, each release attaches `build-manifest.sha256.json` (SHA-256 of every file in
  `/_next/static` and of the service worker `/sw.js`), and `pnpm verify:deployment <url>`
  downloads every file it lists, checks the public pages load nothing else, and reports
  mismatched, missing and extra files (`docs/verifying-builds.md`)
- **Docker image on GHCR**: `ghcr.io/kanishksharma04/keycrypt` for `linux/amd64` and
  `linux/arm64`, published on release tags with provenance and an SBOM. `docker-compose.yml`
  uses it by default
- SECURITY.md: a review section, a severity guide with KeyCrypt-specific examples, and
  recognition (a thanks list in `docs/security-acknowledgments.md`, advisory credit; no monetary
  bounty yet). `security.txt` gained `Acknowledgments` and a new `Expires`
- **Sign-up control**: `SIGNUPS=open|invite|closed` with `SIGNUP_INVITE_CODE` (compared in
  constant time, rate limited). An unknown value counts as closed
- **Demo instances**: `DEMO_MODE=1` shows "This is a demo instance. Don't store real passwords"
  on every page; `OPERATOR_NAME` is shown with `OPERATOR_CONTACT` on `/privacy` and `/terms`
- **Self-hosting guide** (`docs/self-hosting.md`): HTTPS with Caddy, Traefik or nginx, the
  client-IP header, every setting, scheduled jobs, upgrades, and `scripts/backup.sh` /
  `scripts/restore.sh` (gzipped, timestamped `pg_dump`, keeps the newest 14; one-transaction
  restore). `docker-compose.yml` now passes `TRUSTED_IP_HEADER`, `CRON_SECRET` and
  `SKIP_MIGRATIONS` to the app
- Docs: ADR 0001 on how the account and master passwords relate, with a "Why two passwords?"
  note on sign-up, vault setup and unlock; a plain-English crypto design post
  (`docs/blog/`); launch drafts (`docs/launch/`, not posted); and who KeyCrypt is for, with a
  sourced comparison and roadmap (`docs/positioning.md`)

### Changed

- The activity log is pruned by a daily scheduled job (`GET /api/cron/prune-audit`,
  `CRON_SECRET`), with a once-a-day fallback inside the server when nothing schedules it
- The server reads `NEXT_PUBLIC_APP_URL` at start-up instead of from the build, so one build (or
  the Docker image) works at any address; changing `APP_URL` no longer needs a rebuild

- **Passwords are judged by strength, not character classes**: account and master passwords need
  12 to 128 characters and a "Strong" zxcvbn rating (checked on the server too for account
  passwords). "Password123!" is refused; a long passphrase without symbols is accepted. Sign-up,
  reset and recovery show a strength meter
- The master-password change dialog says the vault key is re-wrapped, not that the vault is
  re-encrypted (it never was, since crypto v2)
- Dependencies: Next.js 16.4.6, `next-auth` 5.0.0-beta.32 with `@auth/prisma-adapter` 2.11.3,
  nodemailer 10.6.2 (which ships its own types), and minor updates (Tailwind CSS 4.3.5,
  `@node-rs/argon2` 2.2.2, `react-hook-form` 7.92, CodeQL action 4.39.5)

### Fixed

- KDF worker tests on Node versions without a global `ErrorEvent`
- The in-memory rate-limit store (the default without Upstash) never deleted entries, so memory
  grew with every new IP or email. Expired entries are now swept at most once a minute and the
  store holds at most 50,000 keys, dropping the least recently used first

### Security

- **Upgraded Next.js and Auth.js past critical advisories**, including remote code execution in
  Next.js's image optimizer and GHSA-8fpg-xm3f-6cx3, where a broken Auth.js configuration made
  the session a truthy error object
- **Fail closed on a broken session**: `auth()` and the proxy treat a visitor as signed in only
  when the session names a user id, so an error object can never pass as a session
- **Extension**: the background worker answers vault requests (above all `status`, which returns
  decrypted logins) only for the extension's own pages; the save-login content script, which runs
  in web pages, may only report a submitted login
- **Build verification now covers the code that handles the master password**: the unlock page's
  chunks and the Argon2id worker were never checked before, because signed-out pages don't load
  them
- The threat model now lists forged share senders, the per-email sign-in lockout and the
  lack of vault-key rotation as not covered, with the planned fixes

## [0.2.0] - 2026-11-10

### Added

- `LICENSE` file with the MIT license, and `"license": "MIT"` in `package.json` and
  `extension/package.json`
- `pnpm check:env` lists, by name only, which required (`DATABASE_URL`, `AUTH_SECRET`,
  `NEXT_PUBLIC_APP_URL`, `AUTH_URL`) and recommended (Upstash, SMTP, `EMAIL_FROM`,
  `TOTP_ENCRYPTION_KEY`) production settings are missing or malformed. Vercel production builds
  print the same report, and a production server logs it once at start-up
- Opt-in migrations for Vercel preview builds: with `PREVIEW_MIGRATIONS=1`, a preview build
  applies pending migrations to its own database first, and refuses when that database is the
  production one (`PRODUCTION_DATABASE_HOST`)
- Server error reporting without a third party: one scrubbed JSON line per failed server request
  on stdout (route pattern, method, error name, digest, time and a redacted, truncated message;
  never request bodies, headers, cookies or action arguments), and error pages that show only the
  error reference. Errors in the browser are never reported
- CI: CodeQL code scanning (on push to `main` and weekly), dependency review on pull requests
  (fails on high-severity vulnerabilities), the browser-extension and Docker-image end-to-end
  tests, and coverage thresholds for `src/lib` (stricter for `src/lib/crypto`) and `src/server`
- Versioned releases: pushing a `v*.*.*` tag runs the checks and publishes a GitHub Release with
  that version's section of this changelog
- This changelog

### Changed

- Landing page finished in its journal style (masthead, numbered sections, margin notes, a
  printed "Fig. 1" of a stored item) with IBM Plex Mono and Fraunces italics, and split into one
  component per section under `src/features/landing`
- The landing page's "What the server can see" note now also says the server can tell how many
  items you have and roughly how large each one is, as README's security table does
- README: tech stack names `hash-wasm` (Argon2id) and zxcvbn, the project structure covers
  `extension/`, `src/app/api/ext`, `e2e/`, `docs/`, `scripts/` and `prisma/migrations`, the UI
  section describes the current design, and a Monitoring section describes error logging; the
  changelog moved here
- The threat model lists a malicious server rolling an item back to an older ciphertext,
  withholding items and changing plain-text metadata as not covered, with the planned fix (a
  per-item version in the AAD and a signed item list) as future work

### Security

- Encrypted exports are now `keycrypt-export` v2: the key is derived with Argon2id and the
  vault's parameters (64 MiB, 3 iterations) instead of PBKDF2, with the parameters in the file
  header and bounds-checked before deriving. v1 files still import
- GitHub Actions are pinned to full commit SHAs

## 2026-11-07

### Added

- **Authenticator items** — a fifth item type for TOTP setup keys and `otpauth://` links, with
  live codes; logins can hold a TOTP key too
- **Folders** — encrypted folder names; create, rename, delete, move and filter
- **Import** — Bitwarden (JSON/CSV), 1Password, LastPass, Chrome/Edge CSV and KeyCrypt encrypted
  exports, parsed and encrypted in the browser. Folders from Bitwarden and KeyCrypt exports are
  kept (matched by name, created if missing)
- **Browser extension (MVP)** — unlock locally and fill logins for the current site
- **Self-hosting** — Docker image and compose file
- Two-factor sign-in, recovery kit, account deletion, recent-activity log

### Changed

- **Export** — encrypted JSON and Bitwarden CSV now include each item's folder
- Vault health ignores logins without a password (SSO, passkey or TOTP-only accounts)
- The view dialog shows the notes of logins, API keys, WiFi and authenticator items
- Vaults are capped at 5,000 items for single creates as well as imports
- **Redesign** — warm paper/charcoal palette with a bronze accent and a serif display face
  (Fraunces); new landing page, unlock screen, vault list and dashboard (health factors with
  per-issue review, folder count, items by type, recent activity), all responsive down to phone
  widths

## 2026-08-11

### Added

- **Command palette** — `⌘K` launcher for navigation, item search, and quick actions (new item,
  lock vault, toggle theme)
- **Vault health score** — dashboard widget flagging weak (zxcvbn), reused, stale and (opt-in)
  breached passwords, computed client-side

### Fixed

- Removed the white background baked into the favicon

## 2026-06-30

### Added

- `Escape` clears and blurs the vault search input
- `/` focuses the search input from anywhere in the vault
- Copy buttons show a `✓` checkmark for 1.5 s after copying
- Password visibility toggles on sign-in, sign-up, and vault unlock forms
- View dialog for all vault item types with reveal toggles and per-field copy buttons
- Relative timestamps (`2h ago`, `3d ago`) on every item card
- Item count label — `5 items` or `2 of 5 items` when filtered
- Smart empty states with contextual messaging for favorites filter vs. search vs. empty vault
- Favorites-only filter toggle in the toolbar
- Clear (×) button on the search input
- Auto-focus name field when any create dialog opens
- Sign-out button in vault header
- User initials avatar with email tooltip
- Lock vault button
- Full PNG brand asset suite — wordmark, app icon, favicon, Apple touch icon, OG image
- Custom favicon replacing default Next.js placeholder
- OpenGraph and Twitter card metadata for rich link previews
- Full `prefers-reduced-motion` support across all animations

### Changed

- Skeleton count matches actual item count instead of a fixed 3
- Shimmer gradient skeleton replacing flat `animate-pulse`
- Staggered `fade-in-up` entrance on vault item list (35 ms delay per card)
- Hover lift (`-translate-y-px`) + icon scale on vault cards, landing feature cards, dashboard
  stat cards
- Dialog: deeper backdrop (`bg-black/40 backdrop-blur-sm`), `shadow-xl`, `slide-in-from-bottom`
  entrance, 200 ms ease
- Dropdown: `shadow-lg`, tighter `zoom-in-[0.97]`, `slide-in-from-top-1`, 150 ms ease
- Input: hover border feedback (`hover:border-ring/40`) on all text inputs
- Theme toggle: rotate crossfade animation (sun `0° → -90°`, moon `90° → 0°`)
- Settings section cards: subtle `shadow-xs` elevation layer

### Fixed

- Vault page crash caused by `useSession` without `SessionProvider` — session data now passed as
  props from the server layout
- Strength meter bars rendering on empty master password field

[Unreleased]: https://github.com/kanishksharma04/KeyCrypt/compare/v0.5.1...HEAD
[0.5.1]: https://github.com/kanishksharma04/KeyCrypt/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/kanishksharma04/KeyCrypt/compare/v0.4.5...v0.5.0
[0.4.5]: https://github.com/kanishksharma04/KeyCrypt/compare/v0.4.4...v0.4.5
[0.4.4]: https://github.com/kanishksharma04/KeyCrypt/compare/v0.4.3...v0.4.4
[0.4.3]: https://github.com/kanishksharma04/KeyCrypt/compare/v0.4.2...v0.4.3
[0.4.2]: https://github.com/kanishksharma04/KeyCrypt/releases/tag/v0.4.2
[0.4.1]: https://github.com/kanishksharma04/KeyCrypt/releases/tag/v0.4.1
[0.4.0]: https://github.com/kanishksharma04/KeyCrypt/releases/tag/v0.4.0
[0.3.0]: https://github.com/kanishksharma04/KeyCrypt/releases/tag/v0.3.0
[0.2.0]: https://github.com/kanishksharma04/KeyCrypt/tree/af7ae14
