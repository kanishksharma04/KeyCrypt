# Cutting a release

For maintainers with the release-manager role ([MAINTAINERS.md](../MAINTAINERS.md)).

## What a release produces

A tag `vX.Y.Z` triggers two workflows:

| Workflow                               | Produces                                                                                                                                                                                                                                                                                                                                                                                                              |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.github/workflows/release.yml`        | Runs the checks and publishes the GitHub Release with the CHANGELOG section as notes. Then builds production once (`vercel build --prod`), hashes and signs that output, applies migrations, deploys exactly it (`vercel deploy --prebuilt --prod`) and attaches `build-manifest.sha256.json` and its signature. Then it verifies production serves that build, smoke-tests it and rolls back if the smoke test fails |
| `.github/workflows/docker-publish.yml` | `ghcr.io/kanishksharma04/keycrypt:X.Y.Z`, `X.Y` and `latest`, for `linux/amd64` and `linux/arm64`, with provenance, an SBOM and a cosign signature                                                                                                                                                                                                                                                                    |

**Production is deployed only by a release.** `vercel.json` turns off Vercel's Git deployments of
`main`, so merging to `main` no longer changes production; tagging does. Production migrations
run only in the release workflow, right before the deploy
([verifying-builds.md](verifying-builds.md#how-production-gets-its-build)).

The browser extension isn't part of a release: it is packaged and submitted to the stores by hand
(below).

## Secrets it needs

| Secret                               | Where                                                                                                | Why                                                                                                                                                                                                                 |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` | GitHub → Settings → Secrets and variables → Actions, **and** the production deployment's environment | Next.js derives server-action ids in the client chunks from it, so the manifest only matches production if both use the same value ([verifying-builds.md](verifying-builds.md)). Without it the manifest job fails. |
| `VERCEL_TOKEN`                       | GitHub Actions secret                                                                                | A Vercel access token (Account Settings → Tokens), scoped to the project's team, for `vercel pull`, `build` and `deploy`.                                                                                           |
| `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` | GitHub Actions secrets                                                                               | The team and project ids (`.vercel/project.json` after `vercel link`). Not secret, but kept with the token.                                                                                                         |
| `PRODUCTION_DATABASE_URL`            | GitHub → Settings → Environments → `production` (environment secret)                                 | Production migrations (`prisma migrate deploy`). Use the direct connection; a Neon pooler URL works too (`-pooler` is dropped). Add required reviewers to the environment to approve each production deploy.        |
| `GITHUB_TOKEN`                       | Provided by GitHub                                                                                   | Publishes the release and pushes the image to GHCR.                                                                                                                                                                 |
| `id-token: write`                    | Workflow permission (no secret)                                                                      | Keyless cosign signing of the manifest and the image.                                                                                                                                                               |

Optional repository **variable** (not a secret) `PRODUCTION_URL`, e.g. `https://keycrypt-woad.vercel.app`:
when set, the workflow checks production with `verify:deployment --verify-signature` after deploying.

Never print these values. Rotate `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` in both places at once when a
maintainer with access steps down, and revoke `VERCEL_TOKEN` too. The full inventory, with
rotation steps and expiry dates, is under [Secrets](#secrets).

## Secrets

Every secret and setting KeyCrypt's own deployment uses, **by name only**. Never paste a value
into an issue, a commit, a log or a chat. "Maintainer" means the lead maintainer
([MAINTAINERS.md](../MAINTAINERS.md)), who is the only admin of the GitHub repository and the only
member of the Vercel team. Values on Vercel are stored as **Sensitive** (they can't be read back,
so keep the source of each in your own password manager).

Changes to Vercel variables take effect on the **next production deploy**: the next release, or a
re-run of the latest release's deploy job (Actions → Release → the run → "Re-run" on the deploy
job). Never deploy with a local `vercel --prod`: it skips the signed build.

### GitHub repository secrets (Settings → Secrets and variables → Actions)

| Name                                 | Used by                                                     | Rotate how                                                                                                                                       | Expires                                                              |
| ------------------------------------ | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| `VERCEL_TOKEN`                       | `release.yml` deploy job (`vercel pull`, `build`, `deploy`) | Vercel → Account Settings → Tokens: create a team-scoped token, replace the secret, delete the old token, update `.github/secret-expiry.json`.   | **about 2027-03-04** (90-day token); tracked in `secret-expiry.json` |
| `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` | `release.yml` build                                         | `openssl rand -base64 32`; set the same value here **and** on Vercel Production at once, then release. A mismatch makes the manifest check fail. | never                                                                |
| `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` | `release.yml`                                               | Not secret; change only if the project moves (`.vercel/project.json` after `vercel link`).                                                       | never                                                                |
| `GITHUB_TOKEN`                       | every workflow                                              | Issued by GitHub per job; nothing to rotate.                                                                                                     | end of each job                                                      |

Repository **variable** (not a secret): `PRODUCTION_URL`, the address `release.yml` verifies after
deploying.

### GitHub environment `Production` (Settings → Environments)

| Name                      | Used by                                        | Rotate how                                                                                                                                   | Expires |
| ------------------------- | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| `PRODUCTION_DATABASE_URL` | `release.yml` migration step (direct Neon URL) | Neon → the role → reset password; update this secret **and** `DATABASE_URL` on Vercel together, then re-run the latest release's deploy job. | never   |

The `Preview`, `Preview – keycrypt` and `Production – keycrypt` environments are created by
Vercel's GitHub integration for deployment statuses; they hold no secrets.

### Vercel Production (Project → Settings → Environment Variables)

| Name                                                                        | Used for                                           | Rotate how                                                                                                                                               | Expires                                               |
| --------------------------------------------------------------------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `DATABASE_URL`                                                              | the app's database connection (Neon, pooled)       | with `PRODUCTION_DATABASE_URL`, above                                                                                                                    | never                                                 |
| `AUTH_SECRET`                                                               | signing sessions and password-confirmation cookies | `openssl rand -base64 32`. **Signs everyone out.**                                                                                                       | never                                                 |
| `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`                                        | server-action ids (must equal the GitHub secret)   | with the GitHub secret, above                                                                                                                            | never                                                 |
| `TOTP_ENCRYPTION_KEY`                                                       | encrypting two-factor secrets in the database      | Can't be swapped alone: existing two-factor setups stop working (backup codes still do) and users must set it up again. Plan it.                         | never                                                 |
| `CRON_SECRET`                                                               | Vercel Cron's call to `/api/cron/prune-audit`      | `openssl rand -base64 32 \| vercel env add CRON_SECRET production --sensitive` (after `vercel env rm`), then deploy.                                     | never                                                 |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`                        | shared rate limits                                 | Upstash console → the database → reset credentials; replace both, then deploy. Counters survive.                                                         | never                                                 |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM`            | sending email                                      | The provider's console: create new SMTP credentials, replace `SMTP_USER`/`SMTP_PASS`, deploy, send a test email from `/admin`, then delete the old ones. | per provider (add any expiry to `secret-expiry.json`) |
| `SIGNUP_INVITE_CODE`                                                        | invite-only sign-up                                | `openssl rand -base64 18`; replacing it stops old invitations working.                                                                                   | never                                                 |
| `SIGNUPS`, `DEMO_MODE`, `ADMIN_EMAILS`, `OPERATOR_NAME`, `OPERATOR_CONTACT` | settings, not secrets                              | change and deploy                                                                                                                                        | n/a                                                   |
| `AUTH_URL`, `AUTH_TRUST_HOST`, `NEXT_PUBLIC_APP_URL`                        | the public address (not secrets)                   | change only with the domain                                                                                                                              | n/a                                                   |

### Local `.env` (development only, never committed)

`DATABASE_URL`, `NEXT_PUBLIC_APP_URL`, `AUTH_SECRET`, and optionally `UPSTASH_REDIS_REST_URL`,
`UPSTASH_REDIS_REST_TOKEN` and `SMTP_*` (see [`.env.example`](../.env.example)). Tests also read
`DATABASE_URL_TEST` from the shell. Local values must never be production values: use a local
database, a development `AUTH_SECRET` and, if any, a separate Upstash database. `.gitignore`,
`.dockerignore` and `.vercelignore` keep `.env*` files out of commits, images and uploads.

### Expiry reminders

`.github/secret-expiry.json` lists every secret with a known expiry date
(`{"SECRET_NAME": "YYYY-MM-DD"}`). Every Monday, `.github/workflows/token-expiry-reminder.yml`
opens one issue ("Secrets expire within 21 days: rotate them") when any of them expires within 21
days or already has, and opens no other while that one is open. After rotating, update the date
in the file and close the issue. You can also run it by hand: Actions → Token expiry reminder →
Run workflow.

### If a secret leaked

Rotate it as above, deploy, and check Settings → Recent activity and `/admin`. For a leaked
`AUTH_SECRET` or database URL, also follow the
[account-compromise runbook](runbooks/account-compromise.md#operators).

## Steps

1. **Green main.** CI passes on the commit you'll release, and Dependabot security updates are in.
   Check the Auth.js exit triggers in [ADR 0007](adr/0007-exit-from-the-authjs-beta.md#triggers-for-acting)
   (new `next-auth` advisories or releases, the Next.js peer range).
2. **Changelog.** Move the entries under `## [Unreleased]` in `CHANGELOG.md` into
   `## [X.Y.Z] - YYYY-MM-DD`, grouped as Added, Changed, Fixed and Security, and add the link
   reference at the bottom. `node scripts/changelog-section.mjs vX.Y.Z` must print the section.
3. **Versions.** Set `version` in `package.json`. If the extension changed and you'll submit it to
   the stores, set `extension/package.json` to the same version (the extension follows the app's
   version numbers, so a store version always names an app release).
4. **Commit and tag.**

   ```bash
   git commit -am "chore(release): X.Y.Z"
   git tag -a vX.Y.Z -m "KeyCrypt X.Y.Z"
   git push origin main vX.Y.Z
   ```

5. **Watch the workflows:** `gh run watch` on "Release" and "Docker image". Check that the release
   has `build-manifest.sha256.json` and `build-manifest.sha256.json.sigstore.json`, and that
   `docker buildx imagetools inspect ghcr.io/kanishksharma04/keycrypt:X.Y.Z` lists both platforms.
6. **Check production and the signatures** yourself too (the workflow already did when
   `PRODUCTION_URL` is set):

   ```bash
   gh release download vX.Y.Z -p build-manifest.sha256.json -p build-manifest.sha256.json.sigstore.json
   pnpm verify:deployment https://<production host> --manifest build-manifest.sha256.json --verify-signature
   cosign verify ghcr.io/kanishksharma04/keycrypt:X.Y.Z \
     --certificate-identity "https://github.com/kanishksharma04/KeyCrypt/.github/workflows/docker-publish.yml@refs/tags/vX.Y.Z" \
     --certificate-oidc-issuer https://token.actions.githubusercontent.com
   ```

   `verify:deployment` must print `MATCH`. If it doesn't, say so in the release notes; don't
   claim a match.

7. **Extension (when it changed).**

   ```bash
   KEYCRYPT_APP_URL=https://<default server> pnpm ext:package
   ```

   Upload `extension/packages/keycrypt-<version>-chrome.zip` to the Chrome Web Store and Edge
   Add-ons, and `keycrypt-<version>-firefox.zip` to addons.mozilla.org, using the answers in
   `extension/STORE_LISTING.md`.

8. **Announce** in Discussions, linking the release notes. Security fixes also get a GitHub
   advisory, as in [SECURITY.md](../SECURITY.md).

## If something goes wrong

- **The smoke test failed.** After verifying the build, the deploy job runs
  `scripts/smoke-test.mjs`: `GET /api/health` must answer 200 and a sign-in with a made-up
  address must be refused with `CredentialsSignin`. If either fails three times, the job runs
  `vercel rollback` to the deployment production served before (remembered before deploying) and
  fails. Production is then back on the previous release; Vercel stops moving the production
  domain to new deployments until one is promoted. Fix forward with `X.Y.(Z+1)`, or promote the
  new deployment by hand (`vercel promote <url>`) once the cause is understood. Try the script
  yourself with `node scripts/smoke-test.mjs check https://<production host>`.

- The deploy job failed: production is unchanged unless the migration step already ran (it runs
  right before the deploy). Re-run the job from the Actions page once fixed; it rebuilds from the
  same tag. Migrations must stay backwards-compatible with the previous release for this reason.
- A failed workflow before the release is published: fix on `main`, delete the tag
  (`git push --delete origin vX.Y.Z`, `git tag -d vX.Y.Z`) and tag again.
- After it's published: never move a published tag. Fix forward with `X.Y.(Z+1)`.

## Production health check

`.github/workflows/production-health.yml` runs every 15 minutes (and on demand: Actions →
Production health → Run workflow). It calls `GET $PRODUCTION_URL/api/health` with
`node scripts/smoke-test.mjs check "$PRODUCTION_URL" --only health --attempts 4 --wait 20`, so
one slow cold start isn't reported as an outage. Its only permission is `issues: write`.

- **Still failing after four attempts:** the run fails and opens one issue labelled `incident`,
  "Production health check is failing", or comments on that issue if it is already open. Each
  further failing run adds a comment, never a second issue.
- **Healthy again:** the next passing run comments "Recovered" on the open issue and closes it.

GitHub's schedule is best-effort: runs can start late or be skipped when Actions is busy, so
expect minutes, not seconds, between an outage and the issue. For faster alerts, add an external
uptime monitor on the same URL, and make sure GitHub notifications for new issues reach your
phone (GitHub Mobile, or email for "Issues" on this repository).

When the issue opens: check Vercel's runtime logs and the database provider's status first, then
follow [If something goes wrong](#if-something-goes-wrong). `/api/health` answers 503 when the
instance can't reach the database, so a 503 usually means the database, not the deployment.
