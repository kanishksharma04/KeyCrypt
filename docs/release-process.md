# Cutting a release

For maintainers with the release-manager role ([MAINTAINERS.md](../MAINTAINERS.md)).

## What a release produces

A tag `vX.Y.Z` triggers two workflows:

| Workflow                               | Produces                                                                                                                                                                                                                                                                                                        |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.github/workflows/release.yml`        | Runs the checks and publishes the GitHub Release with the CHANGELOG section as notes. Then builds production once (`vercel build --prod`), hashes and signs that output, applies migrations, deploys exactly it (`vercel deploy --prebuilt --prod`) and attaches `build-manifest.sha256.json` and its signature |
| `.github/workflows/docker-publish.yml` | `ghcr.io/kanishksharma04/keycrypt:X.Y.Z`, `X.Y` and `latest`, for `linux/amd64` and `linux/arm64`, with provenance, an SBOM and a cosign signature                                                                                                                                                              |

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
maintainer with access steps down, and revoke `VERCEL_TOKEN` too.

## Steps

1. **Green main.** CI passes on the commit you'll release, and Dependabot security updates are in.
2. **Changelog.** Move the entries under `## [Unreleased]` in `CHANGELOG.md` into
   `## [X.Y.Z] - YYYY-MM-DD`, grouped as Added, Changed, Fixed and Security, and add the link
   reference at the bottom. `node scripts/changelog-section.mjs vX.Y.Z` must print the section.
3. **Versions.** Set `version` in `package.json`. Bump `extension/package.json` only if the
   extension changed and you'll submit it to the stores.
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

- The deploy job failed: production is unchanged unless the migration step already ran (it runs
  right before the deploy). Re-run the job from the Actions page once fixed; it rebuilds from the
  same tag. Migrations must stay backwards-compatible with the previous release for this reason.
- A failed workflow before the release is published: fix on `main`, delete the tag
  (`git push --delete origin vX.Y.Z`, `git tag -d vX.Y.Z`) and tag again.
- After it's published: never move a published tag. Fix forward with `X.Y.(Z+1)`.
