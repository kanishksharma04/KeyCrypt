# Cutting a release

For maintainers with the release-manager role ([MAINTAINERS.md](../MAINTAINERS.md)).

## What a release produces

A tag `vX.Y.Z` triggers two workflows:

| Workflow                               | Produces                                                                                                                                                              |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.github/workflows/release.yml`        | Runs the checks, publishes the GitHub Release with the CHANGELOG section as notes, then builds with the production settings and attaches `build-manifest.sha256.json` |
| `.github/workflows/docker-publish.yml` | `ghcr.io/kanishksharma04/keycrypt:X.Y.Z`, `X.Y` and `latest`, for `linux/amd64` and `linux/arm64`, with provenance and an SBOM                                        |

The browser extension isn't part of a release: it is packaged and submitted to the stores by hand
(below).

## Secrets it needs

| Secret                               | Where                                                                                                | Why                                                                                                                                                                                                                 |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` | GitHub → Settings → Secrets and variables → Actions, **and** the production deployment's environment | Next.js derives server-action ids in the client chunks from it, so the manifest only matches production if both use the same value ([verifying-builds.md](verifying-builds.md)). Without it the manifest job fails. |
| `GITHUB_TOKEN`                       | Provided by GitHub                                                                                   | Publishes the release and pushes the image to GHCR.                                                                                                                                                                 |

Never print these values. Rotate `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` in both places at once when a
maintainer with access steps down.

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
   has `build-manifest.sha256.json` and that
   `docker buildx imagetools inspect ghcr.io/kanishksharma04/keycrypt:X.Y.Z` lists both platforms.
6. **Check production.** Once production serves the tagged commit
   (`/.well-known/keycrypt-build.json` reports it):

   ```bash
   gh release download vX.Y.Z -p build-manifest.sha256.json
   pnpm verify:deployment https://<production host> --manifest build-manifest.sha256.json
   ```

   It must print `MATCH`. **Known issue (v0.3.0):** Vercel's own Git build of the tagged commit
   doesn't produce the same files as the GitHub Actions build, so this fails for the hosted demo.
   Until production is deployed from the exact build the release hashed (planned: build once in
   CI, `vercel deploy --prebuilt`), record the result in the release notes rather than claiming a match.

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

- A failed workflow before the release is published: fix on `main`, delete the tag
  (`git push --delete origin vX.Y.Z`, `git tag -d vX.Y.Z`) and tag again.
- After it's published: never move a published tag. Fix forward with `X.Y.(Z+1)`.
