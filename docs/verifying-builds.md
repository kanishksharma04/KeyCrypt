# Verifying the code a KeyCrypt deployment serves

KeyCrypt's encryption happens in your browser, in JavaScript the server sends you. If that
JavaScript were changed (a compromised server, or an operator who wants to read vaults), it
could capture your master password the next time you unlock. The threat model lists this as the
main attack KeyCrypt can't fully prevent
([Attacks not covered](threat-model.md#attacks-not-covered)).

Build verification narrows that gap. Every release publishes the SHA-256 of every file the app
serves from `/_next/static`, plus the service worker `/sw.js` (`build-manifest.sha256.json`,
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
and actions key gave identical manifests, with the same or different `NEXT_PUBLIC_APP_URL`. **Not yet verified:** identical
output across operating systems, and that Vercel's build environment produces the same files as
the GitHub Actions runner. Check the first release's manifest against the production deployment
before relying on it.

## Publishing (maintainers)

The release workflow (`.github/workflows/release.yml`, job "Attach the build manifest") runs on
every `v*.*.*` tag, after the GitHub Release is created. It builds with the production settings,
hashes `.next/static` and uploads `build-manifest.sha256.json` to the release. It needs, set by
hand:

- the repository secret **`NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`**: the same value as the production
  deployment's environment variable (a random 32-byte key, base64:
  `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`).

Without it, the job fails instead of publishing a manifest that couldn't match. Production must
then be deployed from the tagged commit with the same key.

**The Docker image** (`ghcr.io/kanishksharma04/keycrypt`) can't use that key: anything in a
public image is public, and a build stores its key in `.next/server/server-reference-manifest.json`.
Each image build therefore has its own key, so an image's `/_next/static` hashes differ from the
release manifest. To verify a container, hash the image's own files instead
(`docker cp <container>:/app/.next/static ./static`, then `sha256sum`) or build the image yourself
from the tag. Because the image's key is readable by anyone who pulls it, it protects nothing.
That is fine for KeyCrypt, which has no inline server actions that close over values.

## Verifying a deployment

```bash
git clone https://github.com/kanishksharma04/KeyCrypt.git && cd KeyCrypt
# The manifest for the version the deployment reports:
curl -s https://keycrypt.example/.well-known/keycrypt-build.json
curl -sLO https://github.com/kanishksharma04/KeyCrypt/releases/download/v0.3.0/build-manifest.sha256.json
node scripts/verify-deployment.mjs https://keycrypt.example --manifest build-manifest.sha256.json
```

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
