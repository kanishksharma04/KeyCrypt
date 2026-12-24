# Verifying the code a KeyCrypt deployment serves

KeyCrypt's encryption happens in your browser, in JavaScript the server sends you. If that
JavaScript were changed (a compromised server, or an operator who wants to read vaults), it
could capture your master password the next time you unlock. The threat model lists this as the
main attack KeyCrypt can't fully prevent
([Attacks not covered](threat-model.md#attacks-not-covered)).

Build verification narrows that gap. Every release publishes the SHA-256 of every file the app
serves from `/_next/static` (source maps aside: they aren't code the browser runs, and Vercel
serves them only to its team), plus the service worker `/sw.js` (`build-manifest.sha256.json`,
attached to the [GitHub Release](https://github.com/kanishksharma04/KeyCrypt/releases)). Anyone
can then fetch each of those files from a deployment and check that they are exactly the
published build.

## What it proves, and what it doesn't

It **does** show that every file of the build a deployment served to you, at the moment you
checked, is the one built by the release workflow from the tagged commit, and that the public
pages load no other scripts. A server that swapped in its own
JavaScript would show up as a mismatch.

It **does not**:

- **protect against a compromised build pipeline.** If the source, a dependency, the release
  workflow or GitHub itself is compromised, the published manifest describes the malicious
  build, and verification passes. It checks "same as published", not "safe".
- **check what you are served later, or what someone else is served.** A malicious server could
  serve the published build to the verifier and something else to a chosen user. Each person can
  only check their own responses.
- **cover inline scripts or the page's HTML.** The `<script>` tags inside each page carry
  per-request data (the CSP nonce, React Server Component payloads) and can't be hashed in
  advance. The CSP only lets scripts with that request's nonce run, and the code itself is in
  the hashed chunks, but a malicious server controls both the HTML and the CSP header.
- **cover the server.** Server code (server actions, API routes) isn't served to you, so it can't
  be checked this way. The zero-knowledge design means the server never receives your master
  password or plaintext anyway, as long as the browser code is genuine.
- **cover the browser extension.** Extension builds come from the browser's store; compare them
  with a build of `extension/` from the same commit.

## What makes two builds identical

`next build` writes the same files for the same inputs. These change the output:

| Input                                    | Why it matters                                                                                                                                                                                                                                                                                                              |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The commit (source and `pnpm-lock.yaml`) | Different code, different dependencies.                                                                                                                                                                                                                                                                                     |
| **Build ID**                             | Set from the git commit SHA (`generateBuildId` in `next.config.ts`, `scripts/lib/build-id.mjs`): `KEYCRYPT_BUILD_ID` if set, else `GITHUB_SHA` or `VERCEL_GIT_COMMIT_SHA`, else `git rev-parse HEAD` (with `-dirty` when tracked files have uncommitted changes), else `unknown`. It appears in `/_next/static/<buildId>/`. |
| **`NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`** | Next.js derives server-action IDs, which appear in the client chunks, from this key. When it isn't set, Next.js picks a random key on every build, and about a fifth of the chunks differ between two builds of the same commit. With a fixed key, two clean builds were byte-identical in testing.                         |
| Next.js, Node and pnpm versions          | Pinned by the lockfile and the workflows (Node 22, pnpm 11.9).                                                                                                                                                                                                                                                              |
| `NODE_ENV`                               | Always `production` for `next build`.                                                                                                                                                                                                                                                                                       |

`NEXT_PUBLIC_APP_URL` does **not** change `.next/static`: no client code reads it (builds for
`https://a.example` and `https://b.example` gave identical manifests), and since 0.3.0 the server
reads it at start-up rather than from the build (`src/lib/app-url.ts`), so one build works at any
address.

The actions key is a deployment setting, not something in this repository. Next.js also uses it
to encrypt variables that inline server actions close over. KeyCrypt's server actions are all
top-level `"use server"` modules with no closed-over values, but treat the key as a secret
anyway: keep it in the hosting provider's settings and in the repository's Actions secrets.

**Tested:** two clean `next build` runs on the same machine (macOS, arm64) with the same build ID
and actions key gave identical manifests, with the same or different `NEXT_PUBLIC_APP_URL`. CI
checks this on every push: the "Reproducible build" job builds each commit twice, the second time
from a separate checkout at another path, and fails if any file in `/_next/static` or `sw.js`
differs (`scripts/compare-manifests.mjs`). On 24 November 2026 the CI recipe was also dry-run
locally: two builds from different paths gave identical manifests (87 files), and `vercel build
--prod` with the same inputs produced the same 87 files plus `/_next/static/not-found.txt`, which
the Vercel output adds. That file is hashed and deployed like the rest.

**Found on v0.3.0:** Vercel's own build of the tagged commit did **not** match the release
manifest: only 4 of 84 files had the same hash. Ruled out, one at a time: the checkout path,
Vercel's environment variables, `NOW_BUILDER`, the deployment ID, the Node and pnpm versions, and
the build cache (a Vercel rebuild without cache gave the same chunks as before). The difference
comes from inside Vercel's hosted build service, which can't be inspected. So production no longer
uses it: see the next section.

## How production gets its build

Since 0.4.0, the hosted demo is deployed only by the release workflow, from the files it hashed
(`.github/workflows/release.yml`, job "Build once, hash, sign and deploy to production"):

1. `vercel pull` (project settings only: the pulled environment file is deleted, because Vercel
   returns placeholders for Sensitive variables) and **`vercel build --prod`** on the GitHub
   Actions runner, with the production actions key, the build ID set to the tagged commit and
   `SKIP_MIGRATIONS=1` (the build never touches the production database). Nothing the build
   outputs depends on the other production settings: the server reads them, including
   `NEXT_PUBLIC_APP_URL`, at runtime.
2. `node scripts/build-manifest.mjs --vercel-output .vercel/output` hashes that **Build Output**,
   the exact files that will be uploaded.
3. **cosign** signs the manifest (keyless, see [Signatures](#signatures)).
4. `pnpm exec node scripts/vercel-build.mjs --migrate-only` applies pending Prisma migrations to the
   production database. This is now the only place production migrations run, right before the
   deploy, so the new code never meets an older schema.
5. **`vercel deploy --prebuilt --prod`** uploads that same output. Vercel doesn't build it again.
6. The manifest and its signature are attached to the GitHub Release, and the workflow runs
   `verify:deployment --verify-signature` against production when the `PRODUCTION_URL` repository
   variable is set.

`vercel.json` sets `git.deploymentEnabled.main` to `false`, so Vercel's Git integration no longer
deploys `main` (production). Between releases, production stays on the last release. Preview
deployments of other branches are unchanged.

## Publishing (maintainers)

The release workflow's deploy job (above) runs on every `v*.*.*` tag, after the GitHub Release is
created. The secrets it needs are listed in [release-process.md](release-process.md#secrets-it-needs);
the one that decides whether the manifest can match is:

- **`NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`**: the same value as the production deployment's
  environment variable (a random 32-byte key, base64:
  `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`). Since production
  now runs the build made in CI, the key used at build time is the one in the GitHub secret; keep
  the Vercel variable equal to it so server actions keep working across deployments.

Without any of its secrets, the job fails before building, and nothing is deployed.

**The Docker image** (`ghcr.io/kanishksharma04/keycrypt`) can't use that key: anything in a
public image is public, and a build stores its key in `.next/server/server-reference-manifest.json`.
Each image build therefore has its own key, so an image's `/_next/static` hashes differ from the
release manifest. To verify a container, hash the image's own files instead
(`docker cp <container>:/app/.next/static ./static`, then `sha256sum`) or build the image yourself
from the tag. Because the image's key is readable by anyone who pulls it, it protects nothing.
That is fine for KeyCrypt, which has no inline server actions that close over values.

## Signatures

Since 0.4.0, releases are signed with [Sigstore](https://www.sigstore.dev/) keyless signing:
GitHub's OIDC token proves which workflow, repository and tag produced a signature, and every
signature is recorded in the public Rekor transparency log. There is no long-lived signing key to
leak. Install [cosign](https://docs.sigstore.dev/cosign/system_config/installation/) to check
them.

**The build manifest** (`build-manifest.sha256.json.sigstore.json` is attached to each release):

```bash
gh release download v0.4.0 -R kanishksharma04/KeyCrypt \
  -p build-manifest.sha256.json -p build-manifest.sha256.json.sigstore.json
cosign verify-blob build-manifest.sha256.json \
  --bundle build-manifest.sha256.json.sigstore.json \
  --certificate-identity "https://github.com/kanishksharma04/KeyCrypt/.github/workflows/release.yml@refs/tags/v0.4.0" \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

**The Docker image** (signed by digest, so every tag and platform of that push is covered):

```bash
cosign verify ghcr.io/kanishksharma04/keycrypt:0.4.0 \
  --certificate-identity "https://github.com/kanishksharma04/KeyCrypt/.github/workflows/docker-publish.yml@refs/tags/v0.4.0" \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

Both print `Verified OK` (the image check prints the verified signatures as JSON). A signature
says which workflow built the file from which tag. Like the manifest itself, it can't tell you
that the workflow or the source was not compromised. v0.3.0 and earlier aren't signed.

## Verifying a deployment

```bash
git clone https://github.com/kanishksharma04/KeyCrypt.git && cd KeyCrypt
# The manifest for the version the deployment reports:
curl -s https://keycrypt.example/.well-known/keycrypt-build.json
curl -sLO https://github.com/kanishksharma04/KeyCrypt/releases/download/v0.3.0/build-manifest.sha256.json
node scripts/verify-deployment.mjs https://keycrypt.example --manifest build-manifest.sha256.json
# 0.4.0 and later: also check the manifest's signature first (needs cosign)
curl -sLO https://github.com/kanishksharma04/KeyCrypt/releases/download/v0.4.0/build-manifest.sha256.json.sigstore.json
node scripts/verify-deployment.mjs https://keycrypt.example --manifest build-manifest.sha256.json --verify-signature
```

`--verify-signature` runs `cosign verify-blob` and accepts only a signature made by the release
workflow of `kanishksharma04/KeyCrypt` for a version tag (`--signer-repo owner/name` for a fork;
`--bundle <file>` if the bundle isn't next to the manifest). It fails if cosign isn't installed.

`/.well-known/keycrypt-build.json` reports the deployment's version and build ID. The script:

1. compares that build ID with the manifest's;
2. downloads **every file the manifest lists** by its path and hashes it with SHA-256. This is
   what covers the code that handles your master password: the unlock and vault pages' chunks
   (those pages redirect a signed-out visitor to sign in, so their HTML can't be fetched without
   an account), the Argon2id worker, chunks loaded on demand, and the service worker;
3. fetches the pages a signed-out visitor can load (`/`, `/auth/signin`, `/auth/signup`,
   `/offline`, `/privacy`, `/terms`; change them with `--pages /a,/b`) and collects every
   same-origin script and script preload they reference, which must all be in the manifest.

It reports three kinds of difference separately: **mismatched** (served, but with a different
hash), **missing** (in the manifest, but not served) and **extra** (a page loads a script the
manifest doesn't list). It prints `MATCH` and exits 0 only if the build IDs agree and there are
none of these; otherwise it lists each one and exits 1. The script only reads the manifest file
and makes `GET` requests; it needs no account.

Manifests are format version 2 since the service worker was added; the script still reads
version 1 manifests, which list `/_next/static` only.

## Building and checking it yourself

To check that the published manifest really is the tagged commit, rebuild it with the same inputs
(you'll need the deployment's actions key, which only its operator has; a self-hoster can do this
for their own instance):

```bash
git checkout v0.3.0
pnpm install --frozen-lockfile
NEXT_SERVER_ACTIONS_ENCRYPTION_KEY=<the deployment's key> \
DATABASE_URL=postgresql://build:build@localhost:5432/build \
AUTH_SECRET=build-time-placeholder-not-a-secret-0123456789 \
  pnpm build
pnpm build:manifest            # writes build-manifest.sha256.json
cmp build-manifest.sha256.json <downloaded manifest>
```

Self-hosters can verify their own instance the same way: build, run `pnpm build:manifest`, deploy
that build, and run `pnpm verify:deployment <your URL>` against it.
